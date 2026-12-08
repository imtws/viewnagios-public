
function formatDuration(sec) {
    sec = parseInt(sec, 10);
    if (isNaN(sec) || sec <= 0) return '-';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}일 ${h}시간 ${m}분`;
    if (h > 0) return `${h}시간 ${m}분`;
    return `${m}분`;
}
/**
 * ViewNagios - Modern Nagios Viewer & Manager
 */

const AppState = {
    currentTab: 'tactical',
    autoRefreshInterval: 30,
    refreshTimer: null,
    countdownTimer: null,
    countdown: 30,
    selectedTargets: new Map(),
    currentAction: null,
    overviewLayout: (typeof localStorage !== 'undefined' && localStorage.getItem('viewnagios_hg_layout')) || 'grid-4',
    selectedHostgroup: null,
    filters: {
        hostgroups: { search: '', problem_only: false, alarmFilter: '', hostgroup: '', host: '', service: '', showAdvanced: false },
        hosts: { page: 1, limit: 50, state: 'ALL', search: '', hostgroup: '', host: '', ip: '', alarmFilter: '', showAdvanced: false },
        services: { page: 1, limit: 50, state: 'ALL', search: '', host: '', hostgroup: '', service: '', alarmFilter: '', showAdvanced: false },
        problems: { handled: 'unhandled', type: 'all', search: '', hostgroup: '', host: '', service: '', showAdvanced: false },
        logs: { page: 1, limit: 100, type: 'all', search: '', period: '24h', from: '', to: '' },
        commands: { page: 1, limit: 50, search: '' },
        downtimes: { viewMode: 'all', commentType: 'all', commentHostgroup: '', commentHost: '', commentSearch: '', commentPage: 1, commentLimit: 20 },
        availability: { type: 'host', target: '', range: '7d', start_date: '', end_date: '', host: '', service: '', hostgroup: '', state: 'all' }
    },
    cachedData: {
        hostgroupsConfig: [],
        commandsConfig: [],
        allHostNames: [],
        templates: { host_templates: [], service_templates: [] },
        monitorDirs: [],
        programStatus: {}
    }
};
window.AppState = AppState;

/* =========================================================================
 * INITIALIZATION & TAB ROUTING
 * ========================================================================= */

const viewTabs = ['tactical', 'hostgroups', 'hosts', 'services', 'problems', 'downtimes', 'logs', 'availability', 'alarms', 'config'];
let appliedViewHash = null;

function viewRoute(hash = location.hash) {
    const key = hash.slice(1);
    const query = new URLSearchParams(key);
    const group = query.get('hostgroup');
    if (group) return {tab: 'hostgroups', group};
    const host = query.get('scheduleHost');
    if (host) {
        const service = query.get('scheduleService') || '';
        return {tab: service ? 'services' : 'hosts', host, service};
    }
    return {tab: viewTabs.includes(key) ? key : 'tactical'};
}

function renderViewRoute(force = false) {
    const hash = location.hash;
    if (!force && hash === appliedViewHash) return;
    const previous = appliedViewHash === null ? {} : viewRoute(appliedViewHash);
    const route = viewRoute(hash);
    appliedViewHash = hash;
    AppState.preserveScheduleCalendar = route.tab === 'tactical' && Boolean(previous.host);
    if (AppState.selectedHostgroup !== (route.group || null)) hostgroupDetailPage = 1;
    AppState.selectedHostgroup = route.group || null;
    const filters = AppState.filters[route.tab];
    if (filters && history.state?.viewFilters) Object.assign(filters, history.state.viewFilters);
    if (route.host) {
        Object.assign(filters, {
            page: 1, state: 'ALL', search: '', hostgroup: '', alarmFilter: '', host: route.host,
            showAdvanced: true, exactTarget: true, ...(route.service ? {service: route.service} : {ip: ''})
        });
        document.getElementById('view-' + route.tab).replaceChildren();
    } else if (filters?.exactTarget) {
        Object.assign(filters, {page: 1, host: '', exactTarget: false});
        if (route.tab === 'services') filters.service = '';
    }

    if (history.state?.configSection && route.tab === 'config') configTab = history.state.configSection;
    showViewTab(route.tab);
}

function navigateView(hash, options = {}) {
    if (hash === location.hash) {
        if (options.viewFilters || options.configSection) {
            history.replaceState({...history.state, ...options}, '', hash);
            renderViewRoute(true);
        }
        return;
    }
    const current = viewRoute();
    const filters = AppState.filters[current.tab];
    history.replaceState({...history.state, viewFilters: filters ? {...filters} : null,
        configSection: current.tab === 'config' ? configTab : null}, '', location.href);
    history.pushState(options, '', hash);
    renderViewRoute();
}

function clearScheduleTargetLink() {
    if (viewRoute().host) {
        appliedViewHash = '#' + AppState.currentTab;
        history.replaceState({}, '', appliedViewHash);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    initTabs();
    window.addEventListener('popstate', () => renderViewRoute());
    window.addEventListener('hashchange', () => renderViewRoute());
    initAutoRefresh();
    initModals();
    loadTacticalSummary();
    loadTemplatesAndHostsCache();
    if (!location.hash) {
        let savedTab;
        try { savedTab = sessionStorage.getItem('vn_active_tab'); } catch {}
        const tab = viewTabs.includes(savedTab) ? savedTab : 'tactical';
        history.replaceState(history.state, '', '#' + tab);
    }
    renderViewRoute();
});

function initTabs() {
    document.querySelectorAll('[data-tab]').forEach(btn => {
        btn.addEventListener('click', event => {
            event.preventDefault();
            switchTab(btn.dataset.tab);
        });
    });
}

function switchTab(tab, options = {}) {
    if (viewTabs.includes(tab)) navigateView('#' + tab, options);
}

function showViewTab(tab) {
    // Issue 4: Clear selected checkboxes on switching tabs
    clearAllSelections();

    AppState.currentTab = tab;
    try { sessionStorage.setItem('vn_active_tab', tab); } catch(e) {}

    document.querySelectorAll('.nav-item').forEach(item => {
        if (item.getAttribute('data-tab') === tab) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }
    });

    document.querySelectorAll('.tab-view').forEach(view => {
        view.style.display = 'none';
    });

    const targetView = document.getElementById(`view-${tab}`);
    if (targetView) {
        targetView.style.display = 'block';
    }

    const titles = {
        tactical: '대시보드',
        hostgroups: '호스트그룹 오버뷰',
        hosts: '호스트 상태',
        services: '서비스 상태',
        problems: '전체 이슈 현황',
        downtimes: '다운타임 & 메모 관리',
        logs: '이벤트 로그',
        alarms: '알람 통계',
        availability: '가용성 보고서',
        config: '설정 관리'
    };
    const titleEl = document.getElementById('currentViewTitle');
    if (titleEl) {
        titleEl.textContent = titles[tab] || 'ViewNagios';
    }

    loadCurrentTabData();
}

function loadCurrentTabData(silent = false) {
    switch (AppState.currentTab) {
        case 'tactical': loadTacticalView(silent); break;
        case 'hostgroups': loadHostgroupsView(silent); break;
        case 'hosts': loadHostsView(silent); break;
        case 'services': loadServicesView(silent); break;
        case 'problems': loadProblemsView(silent); break;
        case 'downtimes': loadDowntimesView(silent); break;
        case 'logs': loadLogsView(silent); break;
        case 'alarms': loadAlarmStatsView(silent); break;
        case 'availability': loadAvailabilityView(silent); break;
        case 'config': loadConfigView(); break;
    }
}

async function loadTemplatesAndHostsCache() {
    try {
        const [tplRes, hgRes, tpRes, dirsRes] = await Promise.all([
            fetch('api.php?action=get_templates'),
            fetch('api.php?action=get_hostgroups_config'),
            fetch('api.php?action=get_timeperiods'),
            fetch('api.php?action=get_monitor_dirs')
        ]);
        const tplJson = await tplRes.json();
        const hgJson = await hgRes.json();
        const tpJson = await tpRes.json();
        const dirsJson = await dirsRes.json();

        if (tplJson.success && tplJson.templates) {
            AppState.cachedData.templates = tplJson.templates;
        }
        if (hgJson.success && hgJson.hostgroups) {
            AppState.cachedData.hostgroupsConfig = hgJson.hostgroups;
        }
        if (tpJson.success && tpJson.timeperiods) {
            timeperiodsCache = tpJson.timeperiods;
        }
        if (dirsJson.success && dirsJson.dirs) {
            AppState.cachedData.monitorDirs = dirsJson.dirs;
            AppState.cachedData.nagiosPaths = dirsJson.paths;
        }

        // Cache hosts list
        const hostsRes = await fetch('api.php?action=hosts&limit=2000');
        const hostsJson = await hostsRes.json();
        if (hostsJson.success && hostsJson.hosts) {
            AppState.cachedData.allHostNames = hostsJson.hosts.map(h => h.host_name);
        }
    } catch (e) {
        console.error('Failed to load initial cache', e);
    }
}


/* =========================================================================
 * HELPER FUNCTIONS
 * ========================================================================= */

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function memoTargetLabel(item) {
    return item.host_name + (item.service_description ? ' / ' + item.service_description : '');
}

function memoTargetData(item) {
    const {host_name, service_description, memos} = item;
    return escapeHtml(JSON.stringify({host_name, service_description, memos}));
}

function renderMemoDeleteButton(memo) {
    if (!Number.isSafeInteger(Number(memo.comment_id)) || Number(memo.comment_id) <= 0) return '';
    return `<button type="button" class="target-memo-delete" data-memo-id="${Number(memo.comment_id)}" aria-label="메모 삭제"
        onclick="event.stopPropagation(); confirmTargetMemoDelete(this)" title="메모 삭제"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V3h8v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg></button>`;
}

function renderTargetMemoPreview(item, expanded = false) {
    if (!item.memos?.length) return '';
    const [latest, ...previous] = [...item.memos].sort((a, b) => b.entry_time - a.entry_time);
    const meta = memo => `${escapeHtml(memo.author || 'Nagios')} · ${formatUnixTime(memo.entry_time)}`;
    return `<div class="target-memo-preview" data-memo-item="${memoTargetData(item)}">
        <div class="target-memo-meta"><strong>메모</strong><span>${meta(latest)}</span></div>
        <div class="target-memo-text">${escapeHtml(latest.comment_data)}</div>
        <div class="target-memo-actions">${renderMemoDeleteButton(latest)}</div>
        ${previous.length ? `
            <details class="target-memo-history" ${expanded ? 'open' : ''} onclick="event.stopPropagation()">
                <summary>이전 메모 ${previous.length}개 더보기</summary>
                ${previous.map(memo => `
                    <div class="target-memo-previous">
                        <div class="target-memo-meta"><span>${meta(memo)}</span></div>
                        <div class="target-memo-text">${escapeHtml(memo.comment_data)}</div>
                        <div class="target-memo-actions">${renderMemoDeleteButton(memo)}</div>
                    </div>
                `).join('')}
            </details>` : ''}
    </div>`;
}

function confirmTargetMemoDelete(button) {
    const item = JSON.parse(button.closest('[data-memo-item]').dataset.memoItem);
    const id = Number(button.dataset.memoId);
    const memo = item.memos.find(note => Number(note.comment_id) === id);
    if (!memo) return;
    const type = item.service_description ? 'service' : 'host';
    openRemovalDialog('메모를 삭제할까요?', memoTargetLabel(item), [memo.comment_data], '메모 삭제', async () => {
        await postRemoval('delete_comment', {type, comment_id: id});
        return {message: 'Nagios에 삭제 요청을 전달했습니다.'};
    }, () => {
        document.querySelectorAll('[data-memo-item]').forEach(element => {
            if (!element.isConnected) return;
            const value = JSON.parse(element.dataset.memoItem);
            if (value.host_name !== item.host_name || value.service_description !== item.service_description) return;
            value.memos = value.memos.filter(note => Number(note.comment_id) !== id);
            const expanded = element.querySelector('.target-memo-history')?.open;
            element.outerHTML = renderTargetMemoPreview(value, expanded);
        });
    });
}

function parseNagiosComment(commentStr) {
    if (!commentStr) return { isFlapping: false, text: '', brief: '', shortTitle: '' };
    const str = String(commentStr).trim();
    if (str.includes('flapping between different states') || str.includes('flapping stops')) {
        const thresholdMatch = str.match(/\(([^)]+threshold[^)]*)\)/i);
        const detail = thresholdMatch ? thresholdMatch[1] : '';
        return {
            isFlapping: true,
            text: str,
            brief: '상태 플래핑 알림 일시 억제' + (detail ? ` (${detail})` : ''),
            shortTitle: '플래핑 알림 억제'
        };
    }
    return {
        isFlapping: false,
        text: str,
        brief: str,
        shortTitle: str.length > 30 ? str.substring(0, 30) + '...' : str
    };
}

const unixTimeFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
});

function formatUnixTime(ts) {
    if (!ts) return '-';
    const date = new Date(Number(ts) * 1000);
    if (!Number.isFinite(date.getTime())) return '-';
    const parts = Object.fromEntries(unixTimeFormatter.formatToParts(date).map(({type, value}) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function renderPagination(containerId, currentPage, totalPages, onPageClick) {
    const el = document.getElementById(containerId);
    if (!el || totalPages <= 1) {
        if (el) el.innerHTML = '';
        return;
    }

    let pages = [];
    const maxBtns = 7;
    let start = Math.max(1, currentPage - 3);
    let end = Math.min(totalPages, start + maxBtns - 1);
    if (end - start < maxBtns - 1) {
        start = Math.max(1, end - maxBtns + 1);
    }

    let btns = '';
    btns += `<button class="page-btn" ${currentPage === 1 ? 'disabled' : ''} onclick="(${onPageClick})(${currentPage - 1})">&lsaquo;</button>`;

    for (let p = start; p <= end; p++) {
        btns += `<button class="page-btn ${p === currentPage ? 'active' : ''}" onclick="(${onPageClick})(${p})">${p}</button>`;
    }

    btns += `<button class="page-btn" ${currentPage === totalPages ? 'disabled' : ''} onclick="(${onPageClick})(${currentPage + 1})">&rsaquo;</button>`;

    el.innerHTML = `
        <div class="pagination-wrap">
            <div>페이지 <strong>${currentPage}</strong> / ${totalPages}</div>
            <div class="pagination-pages">${btns}</div>
        </div>
    `;
}


function statusAccent(state) {
    switch (state) {
        case 'DOWN':
        case 'UNREACHABLE':
        case 'CRITICAL': return 'critical';
        case 'WARNING': return 'warning';
        case 'UNKNOWN': return 'unknown';
        default: return '';
    }
}

function groupStatusAccent(counts) {
    if (counts.hosts_down > 0 || counts.hosts_unreachable > 0 || counts.services_critical > 0) return 'critical';
    if (counts.services_warning > 0) return 'warning';
    if (counts.services_unknown > 0) return 'unknown';
    return counts.has_problem ? 'critical' : '';
}

function monitoredStatusAccent(item, includeServices = false) {
    const services = includeServices ? item.services_count : null;
    const own = statusAccent(item.state);
    if (own === 'critical' || services?.critical > 0) return 'critical';
    if (own === 'warning' || services?.warning > 0) return 'warning';
    if (own === 'unknown' || services?.unknown > 0) return 'unknown';
    return Number(item.scheduled_downtime_depth) > 0 ? 'downtime' : '';
}
/* =========================================================================
 * AUTO REFRESH
 * ========================================================================= */

function initAutoRefresh() {
    // Auto-refresh is now configured in Settings > Global Controls
    // Load saved preference if any
    const savedInterval = parseInt(localStorage.getItem('viewnagios_refresh_interval') || '30', 10);
    AppState.autoRefreshInterval = isNaN(savedInterval) ? 30 : savedInterval;
    resetRefreshTimer();
}

function resetRefreshTimer() {
    if (AppState.refreshTimer) clearInterval(AppState.refreshTimer);
    if (AppState.countdownTimer) clearInterval(AppState.countdownTimer);

    // Persist the preference
    localStorage.setItem('viewnagios_refresh_interval', String(AppState.autoRefreshInterval));

    if (AppState.autoRefreshInterval <= 0) {
        updateRefreshBadge('일시 정지');
        return;
    }

    AppState.countdown = AppState.autoRefreshInterval;
    updateRefreshBadge(`${AppState.countdown}초`);

    AppState.countdownTimer = setInterval(() => {
        AppState.countdown--;
        if (AppState.countdown <= 0) {
            AppState.countdown = AppState.autoRefreshInterval;
            refreshAllData(true);
        }
        updateRefreshBadge(`${AppState.countdown}초`);
    }, 1000);
}

function updateRefreshBadge(text) {
    const badge = document.getElementById('autoRefreshCountdown');
    if (badge) badge.textContent = text;
}

const viewRefreshRequests = new WeakMap();

function canRefreshView(view) {
    const focused = document.activeElement;
    return AppState.currentTab !== 'config'
        && !AppState.selectedTargets.size
        && !document.querySelector('.modal-overlay.show, .drawer-overlay.show, dialog[open]')
        && !view?.querySelector('tbody input:checked, .target-memo-history[open]')
        && !(view?.contains(focused) && focused.matches('input, select, textarea, [contenteditable="true"]'));
}

function beginViewRefresh(view, silent) {
    const tab = AppState.currentTab;
    const token = {};
    viewRefreshRequests.set(view, token);
    return () => viewRefreshRequests.get(view) === token
        && tab === AppState.currentTab && (!silent || canRefreshView(view));
}

function refreshAllData(silent = false) {
    loadTacticalSummary();
    const view = document.getElementById('view-' + AppState.currentTab);
    if (silent && !canRefreshView(view)) return;
    loadCurrentTabData(silent);
    if (!silent) {
        showToast('데이터 갱신 완료', '최신 모니터링 상태를 성공적으로 불러왔습니다.', 'success');
    }
}

/* =========================================================================
 * TOAST NOTIFICATIONS (Clean SVG, No Tacky Icons)
 * ========================================================================= */

function showToast(title, message, type = 'success') {
    let container = document.querySelector('.toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container';
        container.setAttribute('role', 'status');
        container.setAttribute('aria-live', 'polite');
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    let iconSvg = '';
    if (type === 'error') {
        iconSvg = '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';
    } else if (type === 'warning') {
        iconSvg = '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
    } else {
        iconSvg = '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';
    }

    toast.innerHTML = `
        ${iconSvg}
        <div class="toast-content">
            <div class="toast-title">${escapeHtml(title)}</div>
            <div class="toast-message">${escapeHtml(message)}</div>
        </div>
        <button class="toast-close" onclick="this.parentElement.remove()">&times;</button>
    `;

    container.appendChild(toast);
    toast.offsetHeight;
    toast.classList.add('show');

    setTimeout(() => {
        toast.classList.replace('show', 'hide');
        toast.addEventListener('transitionend', () => {
            toast.remove();
        });
    }, 4200);
}

/* =========================================================================
 * CHECKBOX SELECTION & FLOATING BAR (Issue 4)
 * ========================================================================= */

function registerHostServiceCount(hostName, count) {
    if (!AppState.hostServiceMap) AppState.hostServiceMap = {};
    if (count !== undefined && count !== null) {
        AppState.hostServiceMap[hostName] = count;
    }
}

function toggleTargetSelection(key, type, hostName, serviceDesc = '', isChecked, notifEnabled = null, activeChecksEnabled = null) {
    if (isChecked) {
        if (AppState.currentTab === 'hostgroups'
            && AppState.selectedTargets.size > 0
            && (AppState.selectedTargets.values().next().value.type === 'hostgroup') !== (type === 'hostgroup')) {
            clearAllSelections();
            document.querySelectorAll('input[data-target-key]').forEach(input => {
                if (input.dataset.targetKey === key) input.checked = true;
            });
        }
        if (notifEnabled == null || activeChecksEnabled == null) {
            const input = document.querySelector(`input[data-target-key="${CSS.escape(key)}"]`);
            notifEnabled ??= input?.dataset.notificationsEnabled ?? null;
            activeChecksEnabled ??= input?.dataset.activeChecksEnabled ?? null;
        }
        AppState.selectedTargets.set(key, {
            type: type,
            host_name: hostName,
            service_description: serviceDesc,
            notifications_enabled: notifEnabled,
            active_checks_enabled: activeChecksEnabled
        });
    } else {
        AppState.selectedTargets.delete(key);
    }
    updateSelectAllCheckbox(type);
    updateFloatingActionBar();
}

function updateSelectAllCheckbox(type) {
    const selectAll = document.querySelector(`[data-select-all="${type}"]`);
    const table = selectAll?.closest('table');
    if (table) {
        const inputs = table.querySelectorAll(`[data-select-type="${type}"]`);
        const selected = table.querySelectorAll(`[data-select-type="${type}"]:checked`).length;
        selectAll.checked = selected > 0 && selected === inputs.length;
        selectAll.indeterminate = selected > 0 && selected < inputs.length;
    }
}

function updateFloatingActionBar() {
    const bar = document.getElementById('floatingActionBar');
    const counter = document.getElementById('selectedTargetsCount');
    const operations = document.getElementById('floatingOperations');
    const config = document.getElementById('floatingConfigActions');
    if (!bar) return;
    const settings = document.getElementById('floatingSettings');

    const downtimeCount = AppState.currentTab === 'downtimes' ? getDowntimeSelection('downtime').size : 0;
    const commentCount = AppState.currentTab === 'downtimes' ? getDowntimeSelection('comment').size : 0;
    const recordActions = document.getElementById('floatingRecordActions');
    recordActions.hidden = downtimeCount + commentCount === 0;
    document.getElementById('floatingCancelRecords').hidden = downtimeCount === 0;
    document.getElementById('floatingDeleteComments').hidden = commentCount === 0;

    if (AppState.selectedTargets.size === 0 && recordActions.hidden) {
        bar.classList.remove('show');
        bar.inert = true;
        settings.open = false;
        return;
    }

    bar.inert = false;
    if (!recordActions.hidden) {
        operations.hidden = config.hidden = settings.hidden = true;
        settings.open = false;
        counter.textContent = [downtimeCount && `다운타임 ${downtimeCount}건`, commentCount && `메모 ${commentCount}건`].filter(Boolean).join(', ') + ' 선택됨';
        bar.classList.add('show');
        return;
    }
    document.getElementById('floatingCancelServiceDowntime').hidden =
        !['services', 'hostgroups'].includes(AppState.currentTab) || !hasSelectedTargetDowntime();
    const groupSelection = AppState.selectedTargets.values().next().value?.type === 'hostgroup';
    operations.hidden = groupSelection;
    config.hidden = !['config', 'hosts', 'services', 'hostgroups'].includes(AppState.currentTab);
    settings.hidden = config.hidden;
    if (settings.hidden || groupSelection !== settings.hasAttribute('data-direct') || groupSelection) {
        settings.open = groupSelection && !settings.hidden;
    }
    settings.toggleAttribute('data-direct', groupSelection);
    document.getElementById('floatingEditConfig').hidden = AppState.selectedTargets.size !== 1;
    if (groupSelection) {
        counter.textContent = `호스트그룹 ${AppState.selectedTargets.size}개 선택됨`;
        bar.classList.add('show');
        return;
    }

    let hostCount = 0;
    let serviceCount = 0;
    let notifOffCount = 0;
    let notifOnCount = 0;
    let checkOffCount = 0;
    let checkOnCount = 0;

    AppState.selectedTargets.forEach(target => {
        if (target.type === 'host') hostCount++;
        else if (target.type === 'service') serviceCount++;

        if ([0, '0', false].includes(target.notifications_enabled)) notifOffCount++;
        else notifOnCount++;

        if ([0, '0', false].includes(target.active_checks_enabled)) checkOffCount++;
        else checkOnCount++;
    });

    const hasUnsupportedTarget = hostCount + serviceCount !== AppState.selectedTargets.size;
    document.getElementById('floatingCustomNotification').hidden = hasUnsupportedTarget;
    document.getElementById('floatingAddComment').hidden = hasUnsupportedTarget;

    if (counter) {
        if (hostCount > 0 && serviceCount === 0) {
            counter.textContent = "호스트 " + hostCount + "개 선택됨";
        } else if (hostCount > 0 && serviceCount > 0) {
            counter.textContent = "호스트 " + hostCount + "개, 서비스 " + serviceCount + "개 선택됨";
        } else {
            counter.textContent = "서비스 " + serviceCount + "개 선택됨";
        }
    }

    // Dynamic notification button visibility:
    // If all selected have notifications OFF -> Show ONLY "알람 켜기"
    // If all selected have notifications ON -> Show ONLY "알람 끄기"
    // If mixed -> Show both
    const btnDisable = document.getElementById('floatingBtnDisableNotif');
    const btnEnable = document.getElementById('floatingBtnEnableNotif');
    if (btnDisable && btnEnable) {
        if (notifOffCount > 0 && notifOnCount === 0) {
            btnDisable.style.setProperty('display', 'none', 'important');
            btnEnable.style.setProperty('display', 'inline-flex', 'important');
        } else if (notifOnCount > 0 && notifOffCount === 0) {
            btnDisable.style.setProperty('display', 'inline-flex', 'important');
            btnEnable.style.setProperty('display', 'none', 'important');
        } else {
            btnDisable.style.setProperty('display', 'inline-flex', 'important');
            btnEnable.style.setProperty('display', 'inline-flex', 'important');
        }
    }

    // Dynamic active check button visibility:
    // If all selected have checks OFF -> Show ONLY "점검 켜기"
    // If all selected have checks ON -> Show ONLY "점검 끄기"
    // If mixed -> Show both
    const btnDisableCheck = document.getElementById('floatingBtnDisableCheck');
    const btnEnableCheck = document.getElementById('floatingBtnEnableCheck');
    if (btnDisableCheck && btnEnableCheck) {
        if (checkOffCount > 0 && checkOnCount === 0) {
            btnDisableCheck.style.setProperty('display', 'none', 'important');
            btnEnableCheck.style.setProperty('display', 'inline-flex', 'important');
        } else if (checkOnCount > 0 && checkOffCount === 0) {
            btnDisableCheck.style.setProperty('display', 'inline-flex', 'important');
            btnEnableCheck.style.setProperty('display', 'none', 'important');
        } else {
            btnDisableCheck.style.setProperty('display', 'inline-flex', 'important');
            btnEnableCheck.style.setProperty('display', 'inline-flex', 'important');
        }
    }

    bar.classList.add('show');
}

function quickSelectAndAction(type, hostName, serviceDesc, action) {
    // Single-target action: do NOT select/clear checkboxes or show floating action bar
    AppState.singleActionTarget = {
        type: type,
        host_name: hostName,
        service_description: serviceDesc || ''
    };
    openConfirmModal(action);
}

function clearAllSelections() {
    AppState.selectedTargets.clear();
    document.querySelectorAll('.tab-view .custom-checkbox:is(:checked, :indeterminate)').forEach(cb => {
        cb.checked = false;
        cb.indeterminate = false;
    });
    document.querySelectorAll('.tab-view .selectable-row').forEach(tr => {
        tr.style.background = '';
    });
    document.querySelectorAll('.host-item-card.selected').forEach(card => {
        card.classList.remove('selected');
    });
    document.querySelectorAll('.service-sub-item.selected').forEach(item => {
        item.classList.remove('selected');
    });
    updateFloatingActionBar();
}

function targetFromCheckbox(input) {
    return {
        key: input.dataset.targetKey,
        type: input.dataset.selectType,
        host_name: input.dataset.host,
        service_description: input.dataset.service || '',
        notifications_enabled: input.dataset.notificationsEnabled,
        active_checks_enabled: input.dataset.activeChecksEnabled
    };
}

function applyTargetSelectionBatch(targets, checked) {
    if (!targets.length) return;
    const selected = AppState.selectedTargets;
    const first = selected.values().next().value;
    if (checked && first && AppState.currentTab === 'hostgroups'
        && (first.type === 'hostgroup') !== (targets[0].type === 'hostgroup')) {
        clearAllSelections();
    }

    const keys = new Set();
    const types = new Set();
    for (const { key, ...target } of targets) {
        keys.add(key);
        types.add(target.type);
        if (checked) selected.set(key, target);
        else selected.delete(key);
    }

    const view = document.getElementById(`view-${AppState.currentTab}`);
    view?.querySelectorAll('input[data-target-key]').forEach(input => {
        if (input.checked === checked || !keys.has(input.dataset.targetKey)) return;
        input.checked = checked;
        if (input.closest('.host-item-card') && input.dataset.selectType === 'host') highlightCard(input);
        else if (input.closest('.service-sub-item')) highlightInlineService(input);
        else highlightRow(input);
    });
    types.forEach(updateSelectAllCheckbox);
    updateFloatingActionBar();
}

function selectAllVisibleInView(type) {
    const view = document.getElementById(`view-${AppState.currentTab}`);
    const checkboxes = Array.from(view?.querySelectorAll(`[data-select-type="${type}"]`) || []);
    applyTargetSelectionBatch(checkboxes.map(targetFromCheckbox), !checkboxes.every(input => input.checked));
}

/* =========================================================================
 * CONFIRMATION MODAL & EXECUTION
 * ========================================================================= */

function initModals() {
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                closeModal();
            }
        });
    });
}

function openConfirmModal(actionType) {
    const isSingle = !!AppState.singleActionTarget;
    if (!isSingle && AppState.selectedTargets.size === 0) {
        showToast('선택 대상 없음', '작업을 수행할 대상을 먼저 체크박스로 선택해주세요.', 'warning');
        return;
    }

    AppState.currentAction = actionType;

    const actionInfo = {
        disable_notifications: {
            title: '알람 비활성화 확인',
            desc: '선택한 대상의 알람(알림) 발송을 비활성화하시겠습니까? 장애가 발생해도 노티가 발송되지 않습니다.',
            btnClass: 'btn-danger',
            btnText: '알람 끄기 실행'
        },
        enable_notifications: {
            title: '알람 활성화 확인',
            desc: '선택한 대상의 알람(알림) 발송을 다시 활성화하시겠습니까?',
            btnClass: 'btn-primary',
            btnText: '알람 켜기 실행'
        },
        disable_check: {
            title: '모니터링 점검 비활성화(체크 끄기) 확인',
            desc: '선택한 대상의 능동 모니터링 점검(Active Check)을 비활성화하시겠습니까? 호스트인 경우 호스트 및 소속 모든 서비스의 점검이 일괄 비활성화됩니다. [Disable checks of all services on this host]',
            btnClass: 'btn-danger',
            btnText: '점검 끄기 실행'
        },
        enable_check: {
            title: '모니터링 점검 활성화(체크 켜기) 확인',
            desc: '선택한 대상의 능동 모니터링 점검(Active Check)을 다시 활성화하시겠습니까?',
            btnClass: 'btn-primary',
            btnText: '점검 켜기 실행'
        },
        schedule_downtime: {
            title: '다운타임 예약',
            desc: '선택한 대상의 다운타임을 예약합니다. 지정된 시간 동안 알림이 일시 중단됩니다.',
            btnClass: 'btn-primary',
            btnText: '다운타임 예약'
        },
        add_comment: {
            title: '메모 남기기',
            desc: '선택한 대상마다 같은 메모를 남깁니다. 작성자는 현재 로그인 계정으로 기록됩니다.',
            btnClass: 'btn-primary',
            btnText: '메모 저장'
        },
        custom_notification: {
            title: '사용자 지정 알림',
            desc: '선택한 각 대상의 연락처에 같은 메시지를 보냅니다. Nagios의 알림 설정이 적용됩니다.',
            btnClass: 'btn-primary',
            btnText: '알림 보내기'
        },
        recheck: {
            title: '즉시 재점검 실행',
            desc: '선택한 대상에 대해 즉각적인 강제 점검(Forced Check)을 요청합니다.',
            btnClass: 'btn-primary',
            btnText: '즉시 재점검 실행'
        },
        acknowledge_problem: {
            title: '장애 확인(Acknowledge) 처리',
            desc: '선택한 장애 항목을 확인 처리하여 추가 알람을 억제합니다.',
            btnClass: 'btn-primary',
            btnText: '장애 확인 처리'
        }
    };

    const info = actionInfo[actionType] || {
        title: '작업 확인',
        desc: '선택한 대상에 대해 작업을 수행하시겠습니까?',
        btnClass: 'btn-primary',
        btnText: '실행'
    };

    document.getElementById('confirmModalTitle').textContent = info.title;
    document.getElementById('confirmModalDesc').textContent = info.desc;

    const actionBtn = document.getElementById('confirmModalActionBtn');
    actionBtn.className = `btn ${info.btnClass}`;
    actionBtn.textContent = info.btnText;

    const targetsList = document.getElementById('confirmModalTargetsList');
    targetsList.innerHTML = '';
    const targetsToProcess = isSingle ? [AppState.singleActionTarget] : Array.from(AppState.selectedTargets.values());
    targetsToProcess.slice(0, 50).forEach((target) => {
        const item = document.createElement('div');
        item.className = 'confirm-target-item';
        if (target.type === 'host') {
            item.innerHTML = `<strong>호스트:</strong> ${escapeHtml(target.host_name)}`;
        } else {
            item.innerHTML = `<strong>서비스:</strong> ${escapeHtml(target.host_name)} / <span class="text-sub">${escapeHtml(target.service_description)}</span>`;
        }
        targetsList.appendChild(item);
    });
    if (targetsToProcess.length > 50) {
        const summary = document.createElement('div');
        summary.textContent = `외 ${targetsToProcess.length - 50}개 대상 · 총 ${targetsToProcess.length}개`;
        targetsList.appendChild(summary);
    }

    const customFields = document.getElementById('customNotificationFields');
    const isMemo = actionType === 'add_comment';
    customFields.hidden = !isMemo && actionType !== 'custom_notification';
    if (!customFields.hidden) {
        const input = document.getElementById('customNotificationMessage');
        customFields.querySelector('label').textContent = isMemo ? '메모 내용' : '알림 메시지';
        input.placeholder = isMemo ? '메모를 입력하세요' : '수신자에게 전달할 내용을 입력하세요';
        input.value = '';
    }

    const includeHostServices = actionType === 'schedule_downtime' && targetsToProcess.some(target => target.type === 'host');
    document.getElementById('modalDtIncludeServicesGroup').hidden = !includeHostServices;
    document.getElementById('modalDtIncludeServices').disabled = !includeHostServices;

    document.getElementById('modalDtDurationGroup').hidden = actionType !== 'schedule_downtime';
    const dtFields = document.getElementById('downtimeOptionsGroup');
    if (dtFields) {
        dtFields.style.display = (actionType === 'schedule_downtime' || actionType === 'acknowledge_problem') ? 'block' : 'none';
        if (actionType === 'schedule_downtime') {
            const dtSelect = document.getElementById('modalDtDuration');
            if (dtSelect) {
                dtSelect.value = '60';
                onDtDurationSelectChange('60');
            }
        }
    }

    const confirmModalEl = document.getElementById('confirmModal');
    if (confirmModalEl) {
        confirmModalEl.style.setProperty('display', 'flex', 'important');
        confirmModalEl.classList.add('show');
    }
}

function selectDtDurationPreset(val, btnEl) {
    const sel = document.getElementById('modalDtDuration');
    if (sel) {
        sel.value = String(val);
        onDtDurationSelectChange(String(val));
    }
}

function onDtDurationSelectChange(val) {
    const customWrap = document.getElementById('modalDtCustomDurationWrap');
    const dtInput = document.getElementById('modalDtCustomDateTime');
    const minInput = document.getElementById('modalDtCustomMinutes');
    const notice = document.getElementById('modalDtCalcNotice');

    if (customWrap) {
        customWrap.style.display = (val === 'custom') ? 'block' : 'none';
        if (val === 'custom') {
            if (notice) notice.style.display = 'none';
            // Set default suggested datetime (e.g. today 18:00 or current + 2h)
            if (dtInput && !dtInput.value) {
                const now = new Date();
                const suggested = new Date(now.getTime() + 2 * 3600 * 1000);
                dtInput.placeholder = `예: ${formatDateToColonString(suggested)}`;
            }
            if (dtInput) setTimeout(() => dtInput.focus(), 60);
        }
    }

    document.querySelectorAll('.dt-preset-btn').forEach(btn => {
        const onclickAttr = btn.getAttribute('onclick') || '';
        const isMatch = (val === 'custom' && onclickAttr.includes("'custom'")) || onclickAttr.includes(`(${val},`);
        if (isMatch) {
            btn.classList.add('active');
            btn.style.background = 'var(--toss-blue-light,#eff6ff)';
            btn.style.color = 'var(--toss-blue,#3182f6)';
            btn.style.borderColor = 'var(--toss-blue,#3182f6)';
            btn.style.fontWeight = '700';
        } else {
            btn.classList.remove('active');
            btn.style.background = '';
            btn.style.color = '';
            btn.style.borderColor = '';
            btn.style.fontWeight = '';
        }
    });
}

function parseCustomDateTime(str) {
    if (!str) return null;
    str = str.trim();
    // Normalize YYYY:MM:DD to YYYY-MM-DD
    str = str.replace(/^(\d{4})[:\-\/](\d{1,2})[:\-\/](\d{1,2})/, '$1-$2-$3');
    const m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (m) {
        return new Date(
            parseInt(m[1], 10),
            parseInt(m[2], 10) - 1,
            parseInt(m[3], 10),
            parseInt(m[4] || (m[4] === '0' ? '0' : '23'), 10),
            parseInt(m[5] || (m[5] === '0' ? '0' : '59'), 10),
            parseInt(m[6] || (m[6] === '0' ? '0' : '59'), 10)
        );
    }
    return null;
}

function formatDateToColonString(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}:${m}:${day} ${hh}:${mm}`;
}

function onDtCustomDateTimeInput(val) {
    const notice = document.getElementById('modalDtCalcNotice');
    const minInput = document.getElementById('modalDtCustomMinutes');
    if (!notice) return;

    if (!val || !val.trim()) {
        notice.style.display = 'none';
        return;
    }

    const d = parseCustomDateTime(val);
    if (!d || isNaN(d.getTime())) {
        notice.style.display = 'block';
        notice.style.color = '#ef4444';
        notice.textContent = '올바른 날짜 형식(yyyy:mm:dd 또는 yyyy:mm:dd hh:mm)을 입력해주세요.';
        return;
    }

    const diffMs = d.getTime() - Date.now();
    if (diffMs <= 0) {
        notice.style.display = 'block';
        notice.style.color = '#ef4444';
        notice.textContent = '종료 일시는 현재 시각보다 미래여야 합니다.';
        return;
    }

    const totalMinutes = Math.round(diffMs / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    const timeStr = hours > 0 ? `${hours}시간 ${mins > 0 ? mins + '분' : ''}` : `${mins}분`;

    notice.style.display = 'block';
    notice.style.color = 'var(--toss-blue, #3182f6)';
    notice.innerHTML = `&bull; <strong>${escapeHtml(formatDateToColonString(d))}</strong>까지 총 <strong>${timeStr} (${totalMinutes.toLocaleString()}분)</strong> 동안 다운타임이 적용됩니다.`;

    if (minInput) minInput.value = '';
}

function onDtPickerChange(pickerVal) {
    if (!pickerVal) return;
    const formatted = pickerVal.replace('T', ' ').replace(/-/g, ':');
    const dtInput = document.getElementById('modalDtCustomDateTime');
    if (dtInput) {
        dtInput.value = formatted;
        onDtCustomDateTimeInput(formatted);
    }
}

function onDtCustomMinutesInput(val) {
    const notice = document.getElementById('modalDtCalcNotice');
    const dtInput = document.getElementById('modalDtCustomDateTime');
    if (!notice) return;

    const mins = parseInt(val, 10);
    if (!mins || mins <= 0) {
        notice.style.display = 'none';
        return;
    }

    const targetDate = new Date(Date.now() + mins * 60000);
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    const timeStr = hours > 0 ? `${hours}시간 ${remMins > 0 ? remMins + '분' : ''}` : `${mins}분`;

    notice.style.display = 'block';
    notice.style.color = 'var(--toss-blue, #3182f6)';
    notice.innerHTML = `&bull; 현재부터 <strong>${timeStr}</strong> 뒤인 <strong>${escapeHtml(formatDateToColonString(targetDate))}</strong>까지 다운타임이 적용됩니다.`;

    if (dtInput) dtInput.value = '';
}

function closeModal() {
    document.querySelectorAll('.modal-overlay').forEach(modal => {
        modal.style.setProperty('display', 'none', 'important');
        modal.classList.remove('show');
    });
    const configModal = document.getElementById('configModal');
    if (configModal) {
        configModal.classList.remove('drawer-overlay');
        configModal.innerHTML = '';
    }
    AppState.currentAction = null;
    AppState.singleActionTarget = null;
}

async function runConfirmedJob() {
    const isSingle = !!AppState.singleActionTarget;
    if (!AppState.currentAction || (!isSingle && AppState.selectedTargets.size === 0)) return;

    const actionType = AppState.currentAction;
    const targets = isSingle ? [AppState.singleActionTarget] : Array.from(AppState.selectedTargets.values());
    const actionBtn = document.getElementById('confirmModalActionBtn');

    const customMessage = document.getElementById('customNotificationMessage');
    const needsMessage = ['custom_notification', 'add_comment'].includes(actionType);
    if (needsMessage && !customMessage.value.trim()) {
        showToast(actionType === 'add_comment' ? '메모를 입력해 주세요.' : '알림 메시지를 입력해 주세요.', '', 'warning');
        customMessage.focus();
        return;
    }
    const actionText = actionBtn.textContent;
    actionBtn.disabled = true;
    actionBtn.textContent = '처리 중...';

    const durationInput = document.getElementById('modalDtDuration');
    const customDtInput = document.getElementById('modalDtCustomDateTime');
    const customMinutesInput = document.getElementById('modalDtCustomMinutes');
    let durationMinutes = 60;

    if (actionType === 'schedule_downtime' && durationInput) {
        if (durationInput.value === 'custom') {
            const dtText = customDtInput ? customDtInput.value.trim() : '';
            const minText = customMinutesInput ? customMinutesInput.value.trim() : '';

            if (dtText) {
                const targetDate = parseCustomDateTime(dtText);
                if (!targetDate || isNaN(targetDate.getTime())) {
                    showToast('입력 오류', '올바른 날짜 형식(예: 2026:11:20 18:00)을 입력해주세요.', 'error');
                    actionBtn.disabled = false;
                    actionBtn.textContent = actionText;
                    return;
                }
                const diffMs = targetDate.getTime() - Date.now();
                if (diffMs <= 0) {
                    showToast('입력 오류', '종료 일시는 현재 시각보다 미래여야 합니다.', 'error');
                    actionBtn.disabled = false;
                    actionBtn.textContent = actionText;
                    return;
                }
                durationMinutes = Math.max(1, Math.round(diffMs / 60000));
            } else if (minText) {
                const customVal = parseInt(minText, 10);
                if (!customVal || customVal <= 0) {
                    showToast('입력 오류', '지속 시간(분)을 1 이상의 숫자로 입력해주세요.', 'error');
                    actionBtn.disabled = false;
                    actionBtn.textContent = actionText;
                    return;
                }
                durationMinutes = customVal;
            } else {
                showToast('입력 오류', '종료 일시(yyyy:mm:dd) 또는 분 단위 시간을 입력해주세요.', 'error');
                actionBtn.disabled = false;
                actionBtn.textContent = actionText;
                return;
            }
        } else {
            durationMinutes = parseInt(durationInput.value, 10) || 60;
        }
    }

    const authorInput = document.getElementById('modalDtAuthor');
    const commentInput = document.getElementById('modalDtComment');
    const incSvcInput = document.getElementById('modalDtIncludeServices');

    const params = {
        duration_minutes: durationMinutes,
        author: authorInput ? authorInput.value.trim() : 'nagiosadmin',
        comment: needsMessage ? customMessage.value.trim() : commentInput ? commentInput.value.trim() : '정기 작업',
        include_services: actionType === 'schedule_downtime' && targets.some(target => target.type === 'host')
            && Boolean(incSvcInput?.checked)
    };

    try {
        const res = await fetch('api.php?action=execute_command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action_type: actionType,
                targets: targets,
                params: params
            })
        });

        const json = await res.json();
        if (json.success || !needsMessage) closeModal();

        if (json.success) {
            const actionLabel = json.action_label || actionType;
            const targetSample = targets.slice(0, 2).map(t => t.host_name + (t.service_description ? ` (${t.service_description})` : '')).join(', ');
            const extraCount = targets.length > 2 ? ` 외 ${targets.length - 2}개` : '';
            const toastMsg = `[${actionLabel}] 대상: ${targetSample}${extraCount} (총 ${targets.length}개 대상 요청)`;

            showToast('Nagios에 요청 전달', toastMsg, 'success');
            if (isSingle) {
                AppState.singleActionTarget = null;
            } else {
                clearAllSelections();
            }

            setTimeout(() => {
                refreshAllData(true);
            }, 800);
        } else {
            showToast('작업 실패', json.message || '작업 처리 중 오류가 발생했습니다.', 'error');
        }
    } catch (err) {
        closeModal();
        showToast('통신 오류', err.message, 'error');
    } finally {
        actionBtn.disabled = false;
    }
}

function editSelectedConfig() {
    if (AppState.selectedTargets.size !== 1) return;
    const [target] = AppState.selectedTargets.values();
    if (target.type === 'hostgroup') {
        editHostgroup(target.host_name);
    } else {
        openHostConfigDrawer(target.host_name, target.service_description || null);
    }
}

function deleteSelectedConfig() {
    const targets = Array.from(AppState.selectedTargets.values(), target => target.type === 'hostgroup'
        ? { type: target.type, hostgroup_name: target.host_name }
        : { type: target.type, host_name: target.host_name, service_description: target.service_description });
    openConfigDeleteDialog(targets, () => {
        clearAllSelections();
        loadCurrentTabData();
    });
}

function openConfigDeleteDialog(targets, onSuccess) {
    if (targets.length === 0) return;
    const labels = { host: '호스트', hostgroup: '호스트그룹', service: '서비스' };
    const counts = new Map();
    for (const target of targets) counts.set(target.type, (counts.get(target.type) || 0) + 1);
    const summary = Array.from(counts, ([type, count]) => `${labels[type]} ${count}개`).join(', ');
    const hosts = targets.filter(target => target.type === 'host');
    const hostServices = hosts.map(target => AppState.hostServiceMap?.[target.host_name]);
    const impact = [];
    if (hosts.length) {
        const count = hostServices.every(Number.isFinite) ? ` ${hostServices.reduce((a, b) => a + b, 0)}개` : '';
        impact.push(`호스트의 서비스${count}도 영향받습니다.`);
    }
    if (counts.has('hostgroup')) impact.push('호스트그룹을 삭제해도 소속 호스트 정의는 유지됩니다.');

    const names = targets.map(target => target.type === 'service'
        ? `${target.host_name} / ${target.service_description}` : target.hostgroup_name || target.host_name);
    openRemovalDialog(`${summary} 삭제할까요?`, impact.join(' ') || '삭제하면 이 서비스의 점검 설정이 제거됩니다.',
        names, '삭제', async () => {
            const result = await postRemoval('delete_config_targets', { targets });
            return { message: result.message };
        }, onSuccess);
}

async function postRemoval(action, data) {
    const response = await fetch(`api.php?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || '요청을 처리하지 못했습니다.');
    return result;
}

function openRemovalDialog(title, description, names, actionLabel, run, onSuccess) {
    const dialog = document.getElementById('configDeleteDialog');
    const form = dialog.querySelector('form');
    const submit = dialog.querySelector('[data-confirm-delete]');
    const cancel = dialog.querySelector('[data-cancel-delete]');
    const error = dialog.querySelector('[role="alert"]');
    dialog.querySelector('h3').textContent = title;
    dialog.querySelector('.modal-desc').textContent = description;
    const list = dialog.querySelector('ul');
    const items = names.slice(0, 50).map(name => {
        const item = document.createElement('li');
        item.textContent = name;
        return item;
    });
    if (names.length > 50) {
        const summary = document.createElement('li');
        summary.textContent = `외 ${names.length - 50}개 대상 · 총 ${names.length}개`;
        items.push(summary);
    }
    list.replaceChildren(...items);
    error.textContent = '';
    submit.textContent = actionLabel;
    dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
    form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        cancel.disabled = true;
        submit.textContent = '처리 중…';
        error.textContent = '';
        try {
            const result = await run();
            if (result.error) {
                error.textContent = result.error;
                return;
            }
            dialog.close();
            showToast(`${actionLabel} 요청 완료`, result.message, 'success');
            onSuccess?.();
        } catch (e) {
            error.textContent = e.message;
        } finally {
            submit.disabled = false;
            cancel.disabled = false;
            submit.textContent = actionLabel;
        }
    };
    dialog.showModal();
}
/* =========================================================================
 * TACTICAL OVERVIEW
 * ========================================================================= */

async function loadTacticalSummary() {
    try {
        const res = await fetch('api.php?action=tactical');
        const json = await res.json();
        if (!json.success) {
            if (!silent) {
                container.innerHTML = '<div class="toss-card p-6 text-center text-red-600">대시보드 로딩 실패: ' + escapeHtml(json.message || "오류") + '</div>';
            }
            return;
        }

        const tac = json.tactical;
        const prog = json.programstatus || {};

        const problemCount = (tac.hosts.problems || 0) + (tac.services.problems || 0);
        const navProbBadge = document.getElementById('navProblemsBadge');
        if (navProbBadge) {
            navProbBadge.textContent = problemCount;
            navProbBadge.style.display = problemCount > 0 ? 'inline-block' : 'none';
        }

        const daemonText = document.getElementById('daemonStatusText');
        if (daemonText) {
            daemonText.textContent = `Nagios Core ${json.info?.version || '4.4'} (PID: ${prog.nagios_pid || '-'})`;
        }
    } catch (e) {
        console.error('Failed to load tactical summary', e);
    }
}

async function loadTacticalView(silent = false) {
    const container = document.getElementById('view-tactical');
    const mayRender = beginViewRefresh(container, silent);
    if (!silent && !container.innerHTML.trim()) {
        container.innerHTML = '<div class="toss-card p-12 text-center text-muted">대시보드 데이터 로딩 중...</div>';
    }

    try {
        const res = await fetch('api.php?action=tactical');
        const json = await res.json();
        if (!mayRender()) return;
        if (!json.success) {
            if (!silent) {
                container.innerHTML = '<div class="toss-card p-6 text-center text-red-600">대시보드 로딩 실패: ' + escapeHtml(json.message || "오류") + '</div>';
            }
            return;
        }

        const tac = json.tactical;
        const prog = json.programstatus || {};
        AppState.cachedData.programStatus = prog;

        const uptimeStr = prog.program_start ? formatDuration(Math.floor(Date.now()/1000) - parseInt(prog.program_start)) : '-';

        const pStats = tac.problems || {};
        const actionableTotal = pStats.actionable_total !== undefined ? pStats.actionable_total : (tac.hosts.problems + tac.services.problems);
        const actionableHosts = pStats.actionable_hosts !== undefined ? pStats.actionable_hosts : tac.hosts.problems;
        const actionableSvcs = pStats.actionable_services !== undefined ? pStats.actionable_services : tac.services.problems;
        const totalProblemCount = pStats.total !== undefined ? pStats.total : (tac.hosts.down + tac.services.critical + tac.services.warning);

        const existingSchedule = silent || AppState.preserveScheduleCalendar
            ? container.querySelector('#dashboardNotificationSchedule') : null;
        AppState.preserveScheduleCalendar = false;
        container.innerHTML = `
            <!-- Stats Grid: 100% Left-Aligned Color Badges Stacked Vertically -->
            <div class="stats-grid">
                <!-- 1. 전체 호스트그룹 -->
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('hostgroups')" title="호스트그룹 오버뷰 바로가기">
                    <div>
                        <div class="stat-header">
                            <span>전체 호스트그룹</span>
                            ${(tac.hostgroups && tac.hostgroups.problems > 0)
                                ? `<span class="pill-dot pill-warn"><span class="status-dot"></span>장애 ${tac.hostgroups.problems}개</span>`
                                : `<span class="pill-dot pill-ok"><span class="status-dot"></span>전체 정상</span>`}
                        </div>
                        <div class="stat-value">${((tac.hostgroups ? tac.hostgroups.total : 0) || (AppState.cachedData.hostgroupsConfig?.length || 0)).toLocaleString()}</div>
                    </div>
                    <div class="stat-breakdown-vertical">
                        <div class="stat-breakdown-row"><span class="pill-dot pill-ok"><span class="status-dot"></span>정상: ${tac.hostgroups ? tac.hostgroups.normal : '-'}개</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot ${tac.hostgroups && tac.hostgroups.problems > 0 ? 'pill-crit' : 'pill-ok'}"><span class="status-dot"></span>장애 포함: ${tac.hostgroups ? tac.hostgroups.problems : 0}개</span></div>
                    </div>
                </div>

                <!-- 2. 전체 호스트 (세로 뱃지) -->
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('hosts', {viewFilters: {state: 'ALL', page: 1}});" title="호스트 목록 바로가기">
                    <div>
                        <div class="stat-header">
                            <span>전체 호스트</span>
                            <span class="pill-dot pill-up"><span class="status-dot"></span>${tac.hosts.up} UP</span>
                        </div>
                        <div class="stat-value">${tac.hosts.total.toLocaleString()}</div>
                    </div>
                    <div class="stat-breakdown-vertical">
                        <div class="stat-breakdown-row"><span class="pill-dot pill-down" title="Down: 체크 실패한 전체 호스트"><span class="status-dot"></span>${tac.hosts.down} Down</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot pill-unreachable" title="호스트 Unreachable"><span class="status-dot"></span>${tac.hosts.unreachable} Unreach</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot pill-pending" title="호스트 Pending"><span class="status-dot"></span>${tac.hosts.pending} Pending</span></div>
                    </div>
                </div>

                <!-- 3. 전체 서비스 (세로 뱃지) -->
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('services', {viewFilters: {state: 'ALL', page: 1}});" title="전체 서비스 목록 바로가기">
                    <div>
                        <div class="stat-header">
                            <span>전체 서비스</span>
                            <span class="pill-dot pill-ok"><span class="status-dot"></span>${tac.services.ok} OK</span>
                        </div>
                        <div class="stat-value">${tac.services.total.toLocaleString()}</div>
                    </div>
                    <div class="stat-breakdown-vertical">
                        <div class="stat-breakdown-row"><span class="pill-dot pill-crit" title="서비스 Critical"><span class="status-dot"></span>${tac.services.critical} Crit</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot pill-warn" title="서비스 Warning"><span class="status-dot"></span>${tac.services.warning} Warn</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot pill-unknown" title="서비스 Unknown"><span class="status-dot"></span>${tac.services.unknown} Unkw</span></div>
                    </div>
                </div>

                <!-- 4. 총 미처리 장애 (4번째 배치) -->
                <div class="stat-card status-card" data-status-accent="${actionableTotal > 0 ? 'critical' : ''}" style="cursor: pointer;" onclick="switchTab('problems', {viewFilters: {handled: 'unhandled'}});" title="미처리 장애: 점검 중인 대상의 처리되지 않은 HARD 장애">
                    <div>
                        <div class="stat-header">
                            <span>총 미처리 장애</span>
                        </div>
                        <div class="stat-value" style="color: var(--status-crit);">${actionableTotal.toLocaleString()}</div>
                    </div>
                    <div class="stat-breakdown-vertical">
                        <div class="stat-breakdown-row"><span class="pill-dot pill-down" title="알람 발생 미처리 호스트"><span class="status-dot"></span>미처리 호스트: ${actionableHosts}대</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot pill-crit" title="알람 발생 미처리 서비스"><span class="status-dot"></span>미처리 서비스: ${actionableSvcs}건</span></div>
                    </div>
                </div>

                <!-- 5. 전체 이슈 현황 (5번째 배치) -->
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('problems', {viewFilters: {handled: 'all'}});" title="전체 이슈 현황 바로가기 (경고, 장애, 알람 제외 포함)">
                    <div>
                        <div class="stat-header">
                            <span>전체 이슈 현황</span>
                        </div>
                        <div class="stat-value" style="color: var(--toss-text-main);">${totalProblemCount.toLocaleString()}</div>
                    </div>
                    <div class="stat-breakdown-vertical">
                        <div class="stat-breakdown-row"><span class="pill-dot pill-down" title="전체 장애 호스트"><span class="status-dot"></span>호스트 장애: ${pStats.total_hosts !== undefined ? pStats.total_hosts : tac.hosts.problems}대</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot pill-crit" title="전체 장애 서비스"><span class="status-dot"></span>서비스 장애: ${pStats.total_services !== undefined ? pStats.total_services : tac.services.problems}건</span></div>
                        <div class="stat-breakdown-row" style="gap: 3px; margin-top: 3px;">
                            <span class="pill pill-crit" style="font-size: 9.5px; padding: 1px 4px; line-height: 1.2;" title="알람 비활성화 항목">알람Off ${pStats.muted_notif || 0}</span>
                            <span class="pill pill-pending" style="font-size: 9.5px; padding: 1px 4px; line-height: 1.2;" title="능동 점검 비활성화 장애">점검Off ${pStats.check_off || 0}</span>
                            <span class="pill pill-pending" style="font-size: 9.5px; padding: 1px 4px; line-height: 1.2;" title="다운타임 적용 항목">다운타임 ${pStats.in_downtime || 0}</span>
                            <span class="pill" style="font-size: 9.5px; padding: 1px 4px; line-height: 1.2; background: var(--status-unknown-bg, #e0e7ff); color: var(--status-unknown, #4338ca); border: 1px solid #c7d2fe; font-weight: 600;" title="장애 확인(ACK) 처리된 항목">ACK ${pStats.acknowledged || 0}</span>
                        </div>
                    </div>
                </div>

                <!-- 6. 데몬 시스템 현황 (세로 뱃지) -->
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('config', {configSection: 'global'});" title="전역 프로세스 제어 설정 바로가기">
                    <div>
                        <div class="stat-header">
                            <span>데몬 시스템 현황</span>
                            <span class="pill-dot pill-ok"><span class="status-dot"></span>RUNNING</span>
                        </div>
                        <div class="stat-value" style="font-size: 20px;">PID ${prog.nagios_pid || '-'}</div>
                    </div>
                    <div class="stat-breakdown-vertical">
                        <div class="stat-breakdown-row"><span class="pill-dot ${prog.enable_notifications == '1' ? 'pill-ok' : 'pill-crit'}"><span class="status-dot"></span>알람 발송: ${prog.enable_notifications == '1' ? '활성화' : '비활성화'}</span></div>
                        <div class="stat-breakdown-row"><span class="pill-dot ${prog.active_service_checks_enabled == '1' ? 'pill-ok' : 'pill-crit'}"><span class="status-dot"></span>체크 실행: ${prog.active_service_checks_enabled == '1' ? '활성화' : '비활성화'}</span></div>
                    </div>
                </div>
            </div>

            <section class="toss-card notification-schedule">
                <div class="toss-card-header">
                    <h2 class="toss-card-title">알림 일정</h2>
                    <span class="text-sub text-xs">KST</span>
                </div>
                <div id="dashboardNotificationSchedule" class="toss-card-body">일정을 불러오는 중…</div>
            </section>

            <!-- Clean System Overview Card -->
            <div class="toss-card">
                <div class="toss-card-header">
                    <div class="toss-card-title">
                        <span>데몬 시스템 현황</span>
                    </div>
                    <span class="text-sub font-mono" style="font-size: 12px;">최근 갱신: ${json.timestamp_str}</span>
                </div>
                <div class="toss-card-body">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span class="pill daemon-uptime" style="background:var(--toss-bg, #f1f5f9); font-size:12px; padding:4px 10px; display:inline-flex; align-items:center; gap:5px;">
                            <svg class="svg-icon" viewBox="0 0 24 24" style="width:12px;height:12px;"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                            가동 시간 &nbsp;<strong>${uptimeStr}</strong>
                        </span>
                    </div>
                </div>
            </div>
        `;
        const schedule = container.querySelector('#dashboardNotificationSchedule');
        if (existingSchedule) schedule.replaceWith(existingSchedule);
        else loadNotificationSchedule(schedule);
    } catch (e) {
        if (!mayRender() || silent) return;
        if (!silent) {
            container.innerHTML = `<div class="toss-card p-6 text-center text-red-600">대시보드 로딩 실패: ${e.message}</div>`;
        }
    }
}

function scheduleTargetLink(host, service = '') {
    const label = host + (service ? ' / ' + service : '');
    const query = new URLSearchParams({scheduleHost: host});
    if (service) query.set('scheduleService', service);
    return `<a class="config-name-link schedule-target-link" data-schedule-target href="#${escapeHtml(query.toString())}">${escapeHtml(label)}</a>`;
}

async function loadNotificationSchedule(panel) {
    try {
        const response = await fetch('api.php?action=notification_schedule');
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error('일정을 불러오지 못했습니다.');
        const today = formatUnixTime(Date.now() / 1000).slice(0, 10);
        let selected = today;
        let month = new Date(today.slice(0, 7) + '-01T00:00:00Z');
        const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
        const dayCodes = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        const dayMs = 86400000;
        const dayKey = offset => new Date(month.getTime() + offset * dayMs).toISOString().slice(0, 10);

        panel.innerHTML = `
            <div class="notification-calendar">
                <div>
                    <div class="notification-calendar-nav">
                        <button type="button" class="btn btn-secondary btn-sm" data-month="-1" aria-label="이전 달">‹</button>
                        <strong data-month-label></strong>
                        <button type="button" class="btn btn-secondary btn-sm" data-month="1" aria-label="다음 달">›</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-today>오늘</button>
                    </div>
                    <div class="notification-calendar-grid" data-days></div>
                </div>
                <div class="notification-calendar-agenda" data-agenda aria-live="polite"></div>
            </div>
            `;

        const periodByWeekday = dayCodes.map(code => data.periods.filter(period => period.rules[code]?.trim()));

        function renderPeriods() {
            const dayIndex = new Date(selected + 'T00:00:00Z').getUTCDay();
            const dayCode = dayCodes[dayIndex];
            return `<section class="notification-periods" aria-label="Timeperiods">
                <div class="notification-period-title"><strong>Timeperiods · ${selected === today ? '오늘' : '선택 날짜'}</strong><span class="text-sub text-xs">${data.periods.length}개</span></div>
                <p class="text-sub text-xs">${weekdays[dayIndex]}요일 기본 규칙입니다. 예외·제외 규칙은 각 시간대를 펼쳐 확인할 수 있습니다.</p>
                ${data.periods.length ? data.periods.map(period => `
                    <details class="notification-period">
                        <summary><span class="notification-period-row">
                            <span><strong>${escapeHtml(period.name)}</strong>
                                ${period.alias && period.alias !== period.name ? `<span class="text-sub">${escapeHtml(period.alias)}</span>` : ''}
                                <small class="text-sub">호스트그룹 ${period.groups.length}개 · 호스트 ${period.hosts.length}대 · 서비스 ${period.services.length}개</small>
                            </span>
                            <span class="notification-period-hours">${escapeHtml(period.rules[dayCode] || '기본 허용 시간 없음')}</span>
                        </span></summary>
                        <dl class="notification-period-rules">
                            ${Object.entries(period.rules).map(([day, range]) => `<dt>${escapeHtml(weekdays[dayCodes.indexOf(day)] || day)}</dt><dd>${escapeHtml(range || '알림 없음')}</dd>`).join('')}
                        </dl>
                        ${[['소속 호스트그룹', period.groups, item => renderHostgroupLinks({hostgroups: [item]})],
                            ['호스트', period.hosts, item => scheduleTargetLink(item)],
                            ['서비스', period.services, item => {
                                const i = item.indexOf(' / ');
                                return i < 0 ? escapeHtml(item) : scheduleTargetLink(item.slice(0, i), item.slice(i + 3));
                            }]].filter(([, items]) => items.length).map(([title, items, render]) => `
                            <details class="notification-period-targets"><summary>${title} ${items.length}개</summary>
                            <ul>${items.map(item => `<li>${render(item)}</li>`).join('')}</ul></details>
                        `).join('')}
                    </details>
                `).join('') : '<p class="text-muted">등록된 Timeperiods가 없습니다.</p>'}
            </section>`;
        }

        function renderDays() {
            panel.querySelector('[data-month-label]').textContent = `${month.getUTCFullYear()}년 ${month.getUTCMonth() + 1}월`;
            const first = month.getUTCDay();
            const total = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
            panel.querySelector('[data-days]').innerHTML = weekdays.map(day => `<span class="text-sub">${day}</span>`).join('')
                + '<span aria-hidden="true"></span>'.repeat(first)
                + Array.from({length: total}, (_, i) => {
                    const key = dayKey(i);
                    const periods = periodByWeekday[(first + i) % 7];
                    const periodLabel = periods.length ? `<span class="notification-calendar-job notification-calendar-period"
                        title="${escapeHtml('Timeperiods 기본 규칙 · ' + periods.map(period => period.name).join(', '))}">
                        ${escapeHtml(periods[0].name)}${periods.length > 1 ? ` +${periods.length - 1}` : ''}
                    </span>` : '';
                    return `<button type="button" data-day="${key}" aria-pressed="${key === selected}"
                        ${key === today ? 'aria-current="date"' : ''} aria-label="${key}${periods.length ? `, Timeperiods 기본 규칙 ${periods.length}개` : ''}">
                        <span class="notification-calendar-date">${i + 1}</span>
                        ${periodLabel}
                    </button>`;
                }).join('');
            panel.querySelector('[data-agenda]').innerHTML = `
                <strong>${selected}</strong>
                ${renderPeriods()}`;
        }

        panel.addEventListener('click', event => {
            const link = event.target.closest('[data-schedule-target]');
            if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                navigateView(link.hash);
                return;
            }
            const button = event.target.closest('button');
            if (!button) return;
            if (button.dataset.day) {
                selected = button.dataset.day;
            } else if (button.dataset.month) {
                month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + Number(button.dataset.month), 1));
                selected = dayKey(0);
            } else if (button.hasAttribute('data-today')) {
                selected = today;
                month = new Date(today.slice(0, 7) + '-01T00:00:00Z');
            } else {
                return;
            }
            renderDays();
            if (button.dataset.day) panel.querySelector(`[data-day="${selected}"]`).focus();
        });
        renderDays();
    } catch (error) {
        panel.textContent = '일정을 불러오지 못했습니다. 대시보드를 새로고침해 주세요.';
    }
}
/* =========================================================================
 * REQUIREMENT 8: HOSTGROUP OVERVIEW (한번에 3개씩 가로 멀티컬럼 뷰)
 * ========================================================================= */

let hostgroupsCache = [];
let hostgroupsCacheIsDetail = false;

async function loadHostgroupsView(silent = false) {
    const container = document.getElementById('view-hostgroups');
    const mayRender = beginViewRefresh(container, silent);
    const hgf = AppState.filters.hostgroups;
    const search = hgf.search;
    const problemOnly = hgf.problem_only;
    const alarmFilter = hgf.alarmFilter || '';
    const hasAdvFilters = !!(hgf.hostgroup || hgf.host || hgf.service);

    // Build filter bar only once (preserve if already rendered to avoid flash)
    if (!container.querySelector('.filter-bar')) {
        container.innerHTML = `
            <div class="filter-bar">
                <div class="filter-group">
                    <button type="button" id="hgBackToList" class="btn btn-secondary btn-sm" onclick="closeHostgroupDetail()" hidden>
                        <span aria-hidden="true">←</span> 전체 호스트그룹 목록으로 돌아가기
                    </button>
                    <div class="segmented-control" id="hgProblemFilter">
                        <button class="segment-btn ${!problemOnly ? 'active' : ''}" onclick="setHostgroupFilter(false)">전체 그룹</button>
                        <button class="segment-btn ${problemOnly ? 'active' : ''}" onclick="setHostgroupFilter(true)">장애 발생 그룹만</button>
                    </div>
                    <div class="segmented-control" style="margin-left: 4px;" id="hgLayoutFilter">
                        <button class="segment-btn ${AppState.overviewLayout === 'grid-1' ? 'active' : ''}" onclick="setOverviewLayout('grid-1')" title="1열 와이드 보기">
                            <svg class="svg-icon" viewBox="0 0 24 24" style="width:13px;height:13px;vertical-align:middle;" stroke="currentColor" fill="none" stroke-width="2">
                                <rect x="3" y="4" width="18" height="16" rx="2"></rect>
                            </svg>
                        </button>
                        <button class="segment-btn ${AppState.overviewLayout === 'grid-2' ? 'active' : ''}" onclick="setOverviewLayout('grid-2')" title="2열 보기">
                            <svg class="svg-icon" viewBox="0 0 24 24" style="width:13px;height:13px;vertical-align:middle;" stroke="currentColor" fill="none" stroke-width="2">
                                <rect x="3" y="4" width="8" height="16" rx="1.5"></rect>
                                <rect x="13" y="4" width="8" height="16" rx="1.5"></rect>
                            </svg>
                        </button>
                        <button class="segment-btn ${AppState.overviewLayout === 'grid-3' ? 'active' : ''}" onclick="setOverviewLayout('grid-3')" title="3열 보기">
                            <svg class="svg-icon" viewBox="0 0 24 24" style="width:13px;height:13px;vertical-align:middle;" stroke="currentColor" fill="none" stroke-width="2">
                                <rect x="3" y="4" width="5" height="16" rx="1"></rect>
                                <rect x="9.5" y="4" width="5" height="16" rx="1"></rect>
                                <rect x="16" y="4" width="5" height="16" rx="1"></rect>
                            </svg>
                        </button>
                        <button class="segment-btn ${AppState.overviewLayout === 'grid-4' ? 'active' : ''}" onclick="setOverviewLayout('grid-4')" title="4열 보기 (최대)">
                            <svg class="svg-icon" viewBox="0 0 24 24" style="width:13px;height:13px;vertical-align:middle;" stroke="currentColor" fill="none" stroke-width="2">
                                <rect x="2" y="4" width="3.8" height="16" rx="0.8"></rect>
                                <rect x="7.4" y="4" width="3.8" height="16" rx="0.8"></rect>
                                <rect x="12.8" y="4" width="3.8" height="16" rx="0.8"></rect>
                                <rect x="18.2" y="4" width="3.8" height="16" rx="0.8"></rect>
                            </svg>
                        </button>
                    </div>
                </div>
                <div id="hgListSearchControls" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                    <select id="hgAlarmFilterSelect" class="modal-input" style="height:32px; font-size:12px; padding:0 8px; width:auto; border-radius:8px;" onchange="setHostgroupAlarmFilter(this.value)" title="알림·점검 상태 필터">
                        <option value="" ${alarmFilter === '' ? 'selected' : ''}>알림·점검 상태 (전체)</option>
                        <option value="notif_off" ${alarmFilter === 'notif_off' ? 'selected' : ''}>알람 발송 비활성화 (OFF)</option>
                        <option value="downtime" ${alarmFilter === 'downtime' ? 'selected' : ''}>다운타임</option>
                        <option value="ack" ${alarmFilter === 'ack' ? 'selected' : ''}>장애 확인됨 (ACK)</option>
                        <option value="check_off" ${alarmFilter === 'check_off' ? 'selected' : ''}>점검 꺼짐</option>
                    </select>
                    <div class="search-input-wrap">
                        <span class="search-icon">
                            <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                        </span>
                        <input type="text" id="hgSearchInput" class="search-input" placeholder="호스트그룹, 호스트, IP 키워드 검색..."
                            value="${escapeHtml(search)}"
                            onkeydown="if(event.key==='Enter') applyHostgroupSearch()">
                    </div>
                    <button class="btn btn-primary btn-sm" onclick="applyHostgroupSearch()">검색</button>
                    <button class="btn ${hgf.showAdvanced || hasAdvFilters ? 'btn-primary' : 'btn-secondary'} btn-sm" id="hgAdvToggleBtn" onclick="toggleHostgroupsAdvancedFilter()">
                        상세 필터${hasAdvFilters ? ' (적용중)' : ''}
                    </button>
                    ${(search || hasAdvFilters || alarmFilter) ? '<button class="btn btn-secondary btn-sm" onclick="resetHostgroupsAllFilters()" title="모든 검색 및 필터 초기화">초기화</button>' : ''}
                </div>
            </div>

            <!-- 호스트그룹 상세 필터 패널 -->
            <div id="hostgroupsAdvancedFilterPanel" style="display:${hgf.showAdvanced ? 'block' : 'none'}; background:var(--toss-card-hover, #f8fafc); border:1px solid var(--toss-border, #e2e8f0); border-radius:10px; padding:12px 16px; margin-bottom:14px;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                    <span style="font-size:12.5px;font-weight:700;color:var(--toss-text-main);">호스트그룹 오버뷰 상세 필터링</span>
                    <span class="text-xs text-sub">호스트그룹명, 소속 호스트명/IP, 서비스명을 키워드로 각각 지정하여 검색합니다.</span>
                </div>
                <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="text-xs text-sub font-semibold">호스트그룹 키워드:</span>
                        <input type="text" id="hgAdvHgInput" class="search-input" style="height:32px;font-size:12px;width:170px;" placeholder="그룹명/별칭 키워드..." value="${escapeHtml(hgf.hostgroup || '')}" onkeydown="if(event.key==='Enter') applyHostgroupsAdvancedFilter()">
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="text-xs text-sub font-semibold">호스트 키워드:</span>
                        <input type="text" id="hgAdvHostInput" class="search-input" style="height:32px;font-size:12px;width:160px;" placeholder="호스트명/IP 키워드..." value="${escapeHtml(hgf.host || '')}" onkeydown="if(event.key==='Enter') applyHostgroupsAdvancedFilter()">
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="text-xs text-sub font-semibold">서비스 키워드:</span>
                        <input type="text" id="hgAdvServiceInput" class="search-input" style="height:32px;font-size:12px;width:160px;" placeholder="서비스명 키워드..." value="${escapeHtml(hgf.service || '')}" onkeydown="if(event.key==='Enter') applyHostgroupsAdvancedFilter()">
                    </div>
                    <button class="btn btn-primary btn-sm" onclick="applyHostgroupsAdvancedFilter()">필터 적용</button>
                    <button class="btn btn-secondary btn-sm" onclick="resetHostgroupsAllFilters()">필터 초기화</button>
                </div>
            </div>

            <div id="hostgroupsContainer"></div>
        `;
    } else {
        // Update filter buttons state without re-rendering
        document.querySelectorAll('#hgProblemFilter .segment-btn').forEach((btn, i) => {
            btn.classList.toggle('active', i === (problemOnly ? 1 : 0));
        });
        const afSel = document.getElementById('hgAlarmFilterSelect');
        if (afSel) afSel.value = alarmFilter;
        const layouts = ['grid-1', 'grid-2', 'grid-3', 'grid-4'];
        document.querySelectorAll('#hgLayoutFilter .segment-btn').forEach((btn, i) => {
            btn.classList.toggle('active', AppState.overviewLayout === layouts[i]);
        });
        const advPanel = document.getElementById('hostgroupsAdvancedFilterPanel');
        if (advPanel) advPanel.style.display = hgf.showAdvanced ? 'block' : 'none';
        const advBtn = document.getElementById('hgAdvToggleBtn');
        if (advBtn) {
            advBtn.className = `btn ${hgf.showAdvanced || hasAdvFilters ? 'btn-primary' : 'btn-secondary'} btn-sm`;
            advBtn.textContent = `상세 필터${hasAdvFilters ? ' (적용중)' : ''}`;
        }
    }

    const dataContainer = document.getElementById('hostgroupsContainer');
    if (!silent && !dataContainer.children.length) {
        dataContainer.innerHTML = '<div class="toss-card p-8 text-center text-muted">호스트그룹 오버뷰 로딩 중...</div>';
    }

    const selectedGroup = AppState.selectedHostgroup;
    try {
        const query = new URLSearchParams(selectedGroup ? { action: 'hostgroups', detail: selectedGroup } : {
            action: 'hostgroups',
            search: search,
            hostgroup: hgf.hostgroup || '',
            host: hgf.host || '',
            service: hgf.service || '',
            problem_only: problemOnly ? '1' : '',
            alarm_filter: alarmFilter
        });
        const res = await fetch(`api.php?${query.toString()}`);
        const json = await res.json();
        if (!mayRender()) return;
        if (AppState.selectedHostgroup !== selectedGroup) return;
        dataContainer.style.opacity = '1';
        if (!json.success) return;

        hostgroupsCache = json.hostgroups;
        hostgroupsCacheIsDetail = Boolean(selectedGroup);
        const expanded = silent ? [...dataContainer.querySelectorAll('.host-services-expand[id]')]
            .map(panel => [panel.id, panel.style.display, panel.scrollTop]) : [];
        const scrollAreas = silent ? [...dataContainer.querySelectorAll('.host-item-card')]
            .filter(card => card.parentElement.scrollTop > 0)
            .map(card => [card.querySelector('input[data-target-key]')?.dataset.targetKey, card.parentElement.scrollTop]) : [];
        renderHostgroupsList(json.hostgroups);
        for (const [id, display, top] of expanded) {
            const panel = document.getElementById(id);
            if (panel) {
                panel.style.setProperty('display', display, 'important');
                panel.scrollTop = top;
            }
        }
        for (const [key, top] of scrollAreas) {
            if (!key) continue;
            const card = dataContainer.querySelector('input[data-target-key="' + CSS.escape(key) + '"]')?.closest('.host-item-card');
            if (card) card.parentElement.scrollTop = top;
        }
        loadServiceDowntimes();
    } catch (e) {
        if (!mayRender() || silent) return;
        dataContainer.style.opacity = '1';
        dataContainer.innerHTML = `<div class="toss-card p-6 text-center" style="color:var(--status-crit)">오버뷰 로딩 실패: ${e.message}</div>`;
    }
}

function setOverviewLayout(layout) {
    AppState.overviewLayout = layout;
    try { localStorage.setItem('viewnagios_hg_layout', layout); } catch (e) {}
    const colClass = (layout === 'grid-1') ? 'columns-1' : (layout === 'grid-2') ? 'columns-2' : (layout === 'grid-3') ? 'columns-3' : 'columns-4';
    const detailGrid = document.getElementById('detailHostsGrid');
    if (detailGrid) {
        detailGrid.className = 'hostgroup-detail-hosts-wrap ' + colClass;
    }
    const hgGrid = document.querySelector('.hostgroups-grid');
    if (hgGrid) {
        hgGrid.className = 'hostgroups-grid ' + colClass;
    }
    const layouts = ['grid-1', 'grid-2', 'grid-3', 'grid-4'];
    document.querySelectorAll('#hgLayoutFilter .segment-btn').forEach((btn, i) => {
        btn.classList.toggle('active', layout === layouts[i]);
    });
}

function setHostgroupAlarmFilter(val) {
    AppState.filters.hostgroups.alarmFilter = val;
    loadHostgroupsView();
}

function toggleHostgroupsAdvancedFilter() {
    AppState.filters.hostgroups.showAdvanced = !AppState.filters.hostgroups.showAdvanced;
    const panel = document.getElementById('hostgroupsAdvancedFilterPanel');
    if (panel) {
        panel.style.display = AppState.filters.hostgroups.showAdvanced ? 'block' : 'none';
    }
    const btn = document.getElementById('hgAdvToggleBtn');
    if (btn) {
        const hasAdv = !!(AppState.filters.hostgroups.hostgroup || AppState.filters.hostgroups.host || AppState.filters.hostgroups.service);
        btn.className = `btn ${AppState.filters.hostgroups.showAdvanced || hasAdv ? 'btn-primary' : 'btn-secondary'} btn-sm`;
    }
}

function applyHostgroupsAdvancedFilter() {
    const hgIn = document.getElementById('hgAdvHgInput');
    const hostIn = document.getElementById('hgAdvHostInput');
    const svcIn = document.getElementById('hgAdvServiceInput');

    AppState.filters.hostgroups.hostgroup = (hgIn ? hgIn.value : '').trim();
    AppState.filters.hostgroups.host = (hostIn ? hostIn.value : '').trim();
    AppState.filters.hostgroups.service = (svcIn ? svcIn.value : '').trim();
    loadHostgroupsView();
}

function resetHostgroupsAllFilters() {
    AppState.filters.hostgroups.search = '';
    AppState.filters.hostgroups.hostgroup = '';
    AppState.filters.hostgroups.host = '';
    AppState.filters.hostgroups.service = '';
    AppState.filters.hostgroups.alarmFilter = '';
    const sIn = document.getElementById('hgSearchInput');
    if (sIn) sIn.value = '';
    const afSel = document.getElementById('hgAlarmFilterSelect');
    if (afSel) afSel.value = '';
    const hgIn = document.getElementById('hgAdvHgInput');
    if (hgIn) hgIn.value = '';
    const hostIn = document.getElementById('hgAdvHostInput');
    if (hostIn) hostIn.value = '';
    const svcIn = document.getElementById('hgAdvServiceInput');
    if (svcIn) svcIn.value = '';
    loadHostgroupsView();
}

let hgSearchTimeout = null;
function debounceHostgroupSearch(val) {
    // Keep value in sync, search triggered by button/Enter
    AppState.filters.hostgroups._draft = val;
}

function applyHostgroupSearch() {
    const input = document.getElementById('hgSearchInput');
    AppState.filters.hostgroups.search = (input ? input.value : AppState.filters.hostgroups._draft || '').trim();
    loadHostgroupsView();
}

function setHostgroupFilter(problemOnly) {
    AppState.filters.hostgroups.problem_only = problemOnly;
    loadHostgroupsView();
}

const hostgroupDetailPageSize = 40;
let hostgroupDetailPage = 1;

function renderHostgroupLinks(item) {
    const names = Array.isArray(item.hostgroups) && item.hostgroups.length
        ? item.hostgroups
        : (item.hostgroup_str || '').split(',').map(name => name.trim()).filter(name => name && name !== '-');
    if (!names.length) return '-';
    return names.map(name => `<a class="config-name-link font-mono text-xs" href="#hostgroup=${encodeURIComponent(name)}"
        data-group="${escapeHtml(name)}" onclick="followHostgroupLink(event, this)">${escapeHtml(name)}</a>`).join(', ');
}

function followHostgroupLink(event, link) {
    event.stopPropagation();
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openHostgroupDetail(link.dataset.group);
}

function openHostgroupDetail(hgName) {
    navigateView('#hostgroup=' + encodeURIComponent(hgName));
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeHostgroupDetail() {
    navigateView('#hostgroups');
}
function renderHostgroupsList(groups) {
    const target = document.getElementById('hostgroupsContainer');
    if (!target) return;
    const detail = Boolean(AppState.selectedHostgroup);
    document.getElementById('hgBackToList').hidden = !detail;
    document.getElementById('hgProblemFilter').hidden = detail;
    document.getElementById('hgListSearchControls').hidden = detail;
    document.getElementById('hostgroupsAdvancedFilterPanel').hidden = detail;

    if (groups.length === 0) {
        target.innerHTML = `
            <div class="toss-card p-12 text-center text-muted">
                <div style="font-size: 16px; font-weight: 700; color: var(--toss-text-main);">검색 결과가 없습니다</div>
                <p class="mt-2 text-sm">조건에 맞는 호스트그룹 또는 호스트가 없습니다.</p>
            </div>
        `;
        return;
    }

        const layoutColClass = (AppState.overviewLayout === 'grid-1') ? 'columns-1' : (AppState.overviewLayout === 'grid-2') ? 'columns-2' : (AppState.overviewLayout === 'grid-3') ? 'columns-3' : 'columns-4';

    // Detail view mode: show ONLY selected hostgroup
    if (AppState.selectedHostgroup) {
        const hg = groups.find(g => g.hostgroup_name === AppState.selectedHostgroup);
        if (hg) {
            const counts = hg.counts || {};
            const hosts = hg.hosts || [];
            const totalPages = Math.max(1, Math.ceil(hosts.length / hostgroupDetailPageSize));
            hostgroupDetailPage = Math.min(hostgroupDetailPage, totalPages);
            const offset = (hostgroupDetailPage - 1) * hostgroupDetailPageSize;
            target.innerHTML = `
                <div class="hostgroup-detail-header status-card" data-status-accent="${groupStatusAccent(counts)}">
                    <label class="hostgroup-title-wrap hostgroup-select-label">
                        ${renderOverviewGroupCheckbox(hg.hostgroup_name)}
                        <span class="hostgroup-text-wrap">
                            <span class="hostgroup-name">${escapeHtml(hg.hostgroup_name)}</span>
                            <span class="hostgroup-alias">${escapeHtml(hg.alias || '')} ${hg.notes ? `<span class="pill pill-pending">${escapeHtml(hg.notes)}</span>` : ''}</span>
                        </span>
                    </label>
                    <div class="hostgroup-overview-actions">
                        ${renderGroupMembersButton(hg.hostgroup_name)}
                    </div>
                        <div class="hostgroup-badges">
                            <span class="pill-dot ${(counts.hosts_down > 0 || counts.hosts_unreachable > 0) ? 'pill-down' : 'pill-up'}" title="호스트: ${counts.hosts_up}/${counts.hosts_total} UP">
                                <span class="status-dot"></span>${counts.hosts_up}/${counts.hosts_total} UP
                            </span>
                            ${counts.services_critical > 0 ? `<span class="pill-dot pill-crit"><span class="status-dot"></span>${counts.services_critical} CRIT</span>` : ''}
                            ${counts.services_warning > 0 ? `<span class="pill-dot pill-warn"><span class="status-dot"></span>${counts.services_warning} WARN</span>` : ''}
                            ${counts.services_unknown > 0 ? `<span class="pill-dot pill-unknown"><span class="status-dot"></span>서비스 UNKNOWN ${counts.services_unknown}</span>` : ''}
                            ${counts.notif_off > 0 ? `<span class="pill pill-crit" style="font-size:10px;padding:1px 6px;" title="알람 비활성화: ${counts.notif_off}건">알람Off ${counts.notif_off}</span>` : ''}
                            ${counts.downtime > 0 ? `<span class="pill pill-pending" style="font-size:10px;padding:1px 6px;" title="다운타임 중: ${counts.downtime}건">다운타임 ${counts.downtime}</span>` : ''}
                            ${counts.ack > 0 ? `<span class="pill" style="font-size:10px;padding:1px 6px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="ACK 중: ${counts.ack}건">ACK ${counts.ack}</span>` : ''}
                        </div>
                </div>

                <div class="hostgroup-card" style="margin-bottom:20px;">
                    <div style="padding: 12px 16px; border-bottom: 1px solid var(--toss-border); display: flex; justify-content: space-between; align-items: center; background: var(--toss-card, #ffffff);">
                        <span style="font-size: 13px; font-weight: 700; color: var(--toss-text-main);">
                            소속 호스트 및 등록 서비스 전체 목록 (${hg.hosts ? hg.hosts.length : 0}대 호스트)
                        </span>
                    </div>
                    <div class="hostgroup-detail-hosts-wrap ${layoutColClass}" id="detailHostsGrid">
                        ${renderHostCardsForGroup(hosts.slice(offset, offset + hostgroupDetailPageSize), true)}
                    </div>
                    <div class="toss-card-body" id="hostgroupDetailPagination"></div>
                </div>
            `;
            renderPagination('hostgroupDetailPagination', hostgroupDetailPage, totalPages, page => {
                hostgroupDetailPage = page;
                renderHostgroupsList(hostgroupsCache);
            });
            return;
        }
    }

    // Preserve expanded service panels across refresh
    const openServicePanels = new Set();
    document.querySelectorAll('.host-services-expand').forEach(el => {
        if (el.style.display !== 'none') {
            openServicePanels.add(el.id);
        }
    });

    // layoutColClass reused
    const gridClass = `hostgroups-grid ${layoutColClass}`;

    let html = `<div class="${gridClass}">`;
    groups.forEach((hg, idx) => {
        const counts = hg.counts || {};

        html += `
            <div class="hostgroup-card status-card" data-status-accent="${groupStatusAccent(counts)}" id="hg-card-${idx}">
                <div class="hostgroup-header hostgroup-overview-header">
                    <div class="hostgroup-header-top">
                        <label class="hostgroup-title-wrap hostgroup-select-label">
                            ${renderOverviewGroupCheckbox(hg.hostgroup_name)}
                            <span class="hostgroup-text-wrap">
                                <span class="hostgroup-name" title="${escapeHtml(hg.hostgroup_name)}">${escapeHtml(hg.hostgroup_name)}</span>
                                <span class="hostgroup-alias" title="${escapeHtml(hg.alias || '')}">${escapeHtml(hg.alias || '')} ${hg.notes ? `<span class="pill pill-pending" style="font-size:9.5px;padding:1px 5px;">${escapeHtml(hg.notes)}</span>` : ''}</span>
                            </span>
                        </label>
                    </div>
                    <div class="hostgroup-overview-actions">
                        ${renderGroupMembersButton(hg.hostgroup_name)}
                        <button type="button" class="btn btn-secondary btn-sm" data-group="${escapeHtml(hg.hostgroup_name)}"
                            onclick="openHostgroupDetail(this.dataset.group)">상태 보기</button>
                    </div>
                    <div class="hostgroup-badges">
                        <span class="pill-dot ${(counts.hosts_down > 0 || counts.hosts_unreachable > 0) ? 'pill-down' : 'pill-up'}" title="호스트: ${counts.hosts_up}/${counts.hosts_total} UP (Down: ${counts.hosts_down})">
                            <span class="status-dot"></span>호스트 ${counts.hosts_up ?? 0}/${counts.hosts_total ?? 0} UP
                        </span>
                        ${counts.services_critical > 0 ? `<span class="pill-dot pill-crit" title="서비스 Critical: ${counts.services_critical}건"><span class="status-dot"></span>서비스 CRIT ${counts.services_critical}</span>` : ''}
                        ${counts.services_warning > 0 ? `<span class="pill-dot pill-warn" title="서비스 Warning: ${counts.services_warning}건"><span class="status-dot"></span>서비스 WARN ${counts.services_warning}</span>` : ''}
                        ${counts.services_unknown > 0 ? `<span class="pill-dot pill-unknown"><span class="status-dot"></span>서비스 UNKNOWN ${counts.services_unknown}</span>` : ''}
                        ${counts.notif_off > 0 ? `<span class="pill pill-crit" style="font-size:10px;padding:1px 5px;" title="알람Off: ${counts.notif_off}건">알람 OFF ${counts.notif_off}</span>` : ''}
                        ${counts.downtime > 0 ? `<span class="pill pill-pending" style="font-size:10px;padding:1px 5px;" title="다운타임: ${counts.downtime}건">다운타임 ${counts.downtime}</span>` : ''}
                        ${counts.ack > 0 ? `<span class="pill" style="font-size:10px;padding:1px 5px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="ACK: ${counts.ack}건">ACK ${counts.ack}</span>` : ''}
                    </div>
                </div>

                <div class="hostgroup-hosts-list" style="display: flex; flex-direction: column; gap: 8px;">
                    ${renderHostCardsForGroup(hg.hosts, false, hg.hostgroup_name)}
                </div>
            </div>
        `;
    });
    html += '</div>';

    target.innerHTML = html;

    // Restore expanded states seamlessly
    openServicePanels.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'flex';
    });
}

let detailServicesExpanded = true;
function toggleAllDetailServices() {
    detailServicesExpanded = !detailServicesExpanded;
    document.querySelectorAll('#detailHostsGrid .host-services-expand').forEach(el => {
        el.style.display = detailServicesExpanded ? 'flex' : 'none';
    });
}
function formatHostgroupDuration({ duration_sec, duration_str }) {
    const seconds = Number(duration_sec);
    if (duration_sec == null || duration_sec === '' || !Number.isFinite(seconds) || seconds < 0) {
        return duration_str || '-';
    }
    const wholeSeconds = Math.floor(seconds);
    const days = Math.floor(wholeSeconds / 86400);
    const hours = Math.floor(wholeSeconds % 86400 / 3600);
    const minutes = Math.floor(wholeSeconds % 3600 / 60);
    return `${days}d ${hours}h ${minutes}m ${wholeSeconds % 60}s`;
}

function renderHostgroupCheckMeta(item) {
    const lastCheck = item.last_check_str === 'Never' ? '점검 기록 없음' : (item.last_check_str || '-');
    const attempt = item.current_attempt != null && item.max_attempts != null
        ? `${item.current_attempt}/${item.max_attempts}` : '-';

    return `<div class="service-sub-check-meta">
        <span>지속 시간 <strong>${escapeHtml(formatHostgroupDuration(item))}</strong></span>
        <span>점검 시도 <strong>${escapeHtml(attempt)}</strong></span>
        <span>마지막 점검 <strong>${escapeHtml(lastCheck)}</strong></span>
    </div>`;
}

function renderHostCardsForGroup(hosts, isDetail = false, hgName = '') {
    if (!hosts || hosts.length === 0) {
        return '<div class="text-muted p-3 text-xs">등록된 호스트가 없습니다.</div>';
    }

    let displayHosts = hosts;
    const totalHosts = hosts.length;

    // Overview mode: limit to max 4 hosts to keep vertical height uniform and allow many rows on screen
    if (!isDetail && totalHosts > 4) {
        const problemHosts = [];
        const normalHosts = [];
        for (const h of hosts) {
            const hasProblem = (h.state !== 'UP' && h.state !== 'PENDING') ||
                ((h.services_count?.critical || 0) > 0) ||
                ((h.services_count?.warning || 0) > 0);
            if (hasProblem) {
                problemHosts.push(h);
            } else {
                normalHosts.push(h);
            }
        }
        displayHosts = problemHosts.concat(normalHosts).slice(0, 4);
    }

    let cardsHtml = displayHosts.map(h => {
        const isUp = h.state === 'UP';
        const isDown = h.state === 'DOWN';
        const pillClass = isUp ? 'pill-up' : isDown ? 'pill-down' : 'pill-unreachable';
        const key = `host:${h.host_name}`;
        const isChecked = AppState.selectedTargets.has(key);
        const sCounts = h.services_count || {};
        const svcCount = h.services ? h.services.length : 0;
        registerHostServiceCount(h.host_name, svcCount);

        let svcNotifOffCount = 0;
        let svcDowntimeCount = 0;
        let svcAckCount = 0;
        if (h.services && Array.isArray(h.services)) {
            h.services.forEach(s => {
                if (s.notifications_enabled === 0 || s.notifications_enabled === '0') svcNotifOffCount++;
                if (parseInt(s.scheduled_downtime_depth, 10) > 0) svcDowntimeCount++;
                if (s.problem_has_been_acknowledged == 1 || s.problem_has_been_acknowledged === '1') svcAckCount++;
            });
        }

        return `
            <div class="host-item-card ${isChecked ? 'selected' : ''}" id="card-${escapeHtml(h.host_name)}" style="cursor: pointer;"
                onclick="rowToggleHostCard(event, '${key}', '${escapeHtml(h.host_name)}', ${h.notifications_enabled})">
                <div class="host-card-top">
                    <div class="host-info-wrap">
                        <input type="checkbox" class="custom-checkbox" data-select-type="host" data-target-key="${key}" data-host="${escapeHtml(h.host_name)}" data-notifications-enabled="${h.notifications_enabled}" data-active-checks-enabled="${h.active_checks_enabled}" ${isChecked ? 'checked' : ''} onclick="event.stopPropagation(); toggleTargetSelection('${key}', 'host', '${escapeHtml(h.host_name)}', '', this.checked, ${h.notifications_enabled}, ${h.active_checks_enabled}); highlightCard(this)">
                        <div style="min-width: 0; flex: 1; overflow: hidden;">
                            <button type="button" class="host-name-txt config-name-link" title="${escapeHtml(h.host_name)}" data-name="${escapeHtml(h.host_name)}" onclick="event.stopPropagation(); openHostConfigDrawer(this.dataset.name)">${escapeHtml(h.host_name)}</button>
                    
                            <div class="host-addr-txt font-mono">${escapeHtml(h.address || '-')}</div>
                        </div>
                    </div>
                    <div class="host-card-badges">
                        ${(h.notifications_enabled === 0 || h.notifications_enabled === '0') ? '<span class="pill pill-crit" style="font-size:10px;padding:1px 5px;" title="호스트 알람 비활성화">알람Off</span>' : (svcNotifOffCount > 0 ? `<span class="pill pill-crit" style="font-size:10px;padding:1px 5px;" title="소속 서비스 알람 비활성화: ${svcNotifOffCount}건">서비스알람Off ${svcNotifOffCount}</span>` : '')}
                        ${(parseInt(h.scheduled_downtime_depth, 10) > 0) ? '<span class="pill pill-pending" style="font-size:10px;padding:1px 5px;" title="다운타임 중">다운타임</span>' : (svcDowntimeCount > 0 ? `<span class="pill pill-pending" style="font-size:10px;padding:1px 5px;" title="소속 서비스 다운타임: ${svcDowntimeCount}건">다운타임 ${svcDowntimeCount}</span>` : '')}
                        ${(h.problem_has_been_acknowledged == 1 || h.problem_has_been_acknowledged === '1') ? '<span class="pill" style="font-size:10px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;padding:1px 6px;" title="담당자가 장애를 확인(ACK)하고 조치 중입니다">확인됨(ACK)</span>' : (svcAckCount > 0 ? `<span class="pill" style="font-size:10px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;padding:1px 6px;" title="소속 서비스 확인(ACK): ${svcAckCount}건">ACK ${svcAckCount}</span>` : '')}
                        ${(h.active_checks_enabled === 0 || h.active_checks_enabled === '0') ? '<span class="pill pill-secondary" style="font-size:10px;padding:1px 5px;" title="능동 점검 비활성화">점검Off</span>' : ''}
                        <span class="pill-dot ${pillClass}" title="호스트 상태: ${h.state}"><span class="status-dot"></span>${h.state}</span>
                    </div>
                </div>
                ${renderHostgroupCheckMeta(h)}
                <div class="host-output-txt truncate font-mono" title="${escapeHtml(h.plugin_output || '-')}">${escapeHtml(h.plugin_output || '-')}</div>
                ${renderTargetMemoPreview(h)}

                <div class="host-service-summary">
                    <span class="pill-dot pill-ok" title="정상 서비스: ${sCounts.ok || 0}건"><span class="status-dot"></span>${sCounts.ok || 0} OK</span>
                    ${sCounts.warning > 0 ? `<span class="pill-dot pill-warn" title="경고 서비스: ${sCounts.warning}건"><span class="status-dot"></span>${sCounts.warning} WARN</span>` : ''}
                    ${sCounts.critical > 0 ? `<span class="pill-dot pill-crit" title="장애 서비스: ${sCounts.critical}건"><span class="status-dot"></span>${sCounts.critical} CRIT</span>` : ''}
                    ${sCounts.unknown > 0 ? `<span class="pill-dot pill-unknown" title="알 수 없음: ${sCounts.unknown}건"><span class="status-dot"></span>${sCounts.unknown} UNK</span>` : ''}
                </div>

                <div class="host-card-bottom" onclick="event.stopPropagation()" style="display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px;">
                    <div style="display:flex;gap:4px;align-items:center;flex-shrink:0;flex-wrap:wrap;">
                        <button class="btn btn-secondary btn-sm" style="padding: 2px 7px; font-size: 11px; font-weight: 500;" onclick="toggleHostAndAllServices('${escapeHtml(h.host_name)}')">
                            호스트+서비스 선택
                        </button>
                        <button class="btn btn-secondary btn-sm" style="padding: 2px 8px; font-size: 11px; font-weight: 600;" onclick="toggleHostServicesInline('${escapeHtml(h.host_name)}')">
                            서비스 ${svcCount}개 ▼
                        </button>
                    </div>
                </div>

                <div class="host-services-expand" id="host-svc-expand-${escapeHtml(h.host_name)}" style="${isDetail ? 'display: flex;' : 'display: none;'}" onclick="event.stopPropagation()">
                    ${renderHostServicesInline(h, isDetail)}
                </div>
            </div>
        `;
    }).join('');

    if (!isDetail && totalHosts > 4) {
        cardsHtml += `
            <div class="more-hosts-banner text-sub text-xs">
                외 ${totalHosts - 4}대
            </div>
        `;
    }

    return cardsHtml;
}

function rowToggleHostCard(event, key, hostName, notifEnabled) {
    const card = event.currentTarget;
    const cb = card.querySelector('input[type="checkbox"]');
    if (!cb) return;
    const newVal = !cb.checked;
    cb.checked = newVal;
    toggleTargetSelection(key, 'host', hostName, '', newVal, notifEnabled);
    highlightCard(cb);
}

function highlightCard(cb) {
    cb.closest('.host-item-card')?.classList.toggle('selected', cb.checked);
}

function toggleHostServicesInline(hostName) {
    const el = document.getElementById(`host-svc-expand-${hostName}`);
    if (el) {
        const computed = window.getComputedStyle(el).display;
        const isHidden = (computed === 'none' || el.style.display === 'none');
        el.style.setProperty('display', isHidden ? 'flex' : 'none', 'important');
    }
}

function rowToggleInlineService(event, sKey, hostName, serviceDesc, notifEnabled) {
    event.stopPropagation();
    const item = event.currentTarget;
    const cb = item.querySelector('input[type="checkbox"]');
    if (!cb) return;
    const newVal = !cb.checked;
    cb.checked = newVal;
    toggleTargetSelection(sKey, 'service', hostName, serviceDesc, newVal, notifEnabled);
    highlightInlineService(cb);
}

function highlightInlineService(cb) {
    const item = cb.closest('.service-sub-item');
    if (item) {
        if (cb.checked) {
            item.classList.add('selected');
        } else {
            item.classList.remove('selected');
        }
    }
}

function toggleHostAndAllServices(hostName) {
    const inputs = Array.from(document.querySelectorAll('#view-hostgroups input[data-target-key]'))
        .filter(input => input.dataset.host === hostName && ['host', 'service'].includes(input.dataset.selectType));
    const targets = inputs.map(targetFromCheckbox);
    const checked = !targets.every(target => AppState.selectedTargets.has(target.key));
    applyTargetSelectionBatch(targets, checked);
}

function renderHostServicesInline(host, isDetail = false) {
    if (!host.services || host.services.length === 0) {
        return '<div class="text-muted text-xs p-2">점검 중인 서비스가 없습니다.</div>';
    }

    return host.services.map(s => {
        const sKey = `service:${host.host_name}:${s.service_description}`;
        const isChecked = AppState.selectedTargets.has(sKey);
        let sPill = 'pill-ok';
        let badgeStyle = 'background:var(--toss-card-hover, #f8fafc);color:var(--toss-text-sub, #475569);border:1px solid var(--toss-border, #e2e8f0);';

        if (s.state === 'WARNING') {
            sPill = 'pill-warn';
            badgeStyle = 'background:var(--status-warn-bg, #fffbeb);color:var(--status-warn, #b45309);border:1px solid #fef3c7;';
        } else if (s.state === 'CRITICAL') {
            sPill = 'pill-crit';
            badgeStyle = 'background:var(--status-crit-bg, #fef2f2);color:var(--status-crit, #b91c1c);border:1px solid var(--status-crit-border, #fecaca);';
        } else if (s.state === 'UNKNOWN') {
            sPill = 'pill-unknown';
            badgeStyle = 'background:var(--status-unknown-bg, #f5f3ff);color:var(--status-unknown, #6d28d9);border:1px solid #ede9fe;';
        }

        const isProblem = (s.state !== 'OK');
        const outputText = s.plugin_output?.trim() || '-';

        return `
            <div class="service-sub-item ${isChecked ? 'selected' : ''} ${isProblem ? 'has-problem' : ''}" style="cursor: pointer;"
                 onclick="rowToggleInlineService(event, '${sKey}', '${escapeHtml(host.host_name)}', '${escapeHtml(s.service_description)}', ${s.notifications_enabled})"
                 title="${escapeHtml(s.service_description)}: ${escapeHtml(outputText)}">
                <div class="service-sub-main">
                    <div style="display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1;">
                        <input type="checkbox" class="custom-checkbox" data-select-type="service" data-target-key="${sKey}" data-host="${escapeHtml(host.host_name)}" data-service="${escapeHtml(s.service_description)}" data-notifications-enabled="${s.notifications_enabled}" data-active-checks-enabled="${s.active_checks_enabled}" ${isChecked ? 'checked' : ''} onclick="event.stopPropagation(); toggleTargetSelection('${sKey}', 'service', '${escapeHtml(host.host_name)}', '${escapeHtml(s.service_description)}', this.checked, ${s.notifications_enabled}, ${s.active_checks_enabled}); highlightInlineService(this);">
                        <span class="truncate font-semibold service-sub-name" title="${escapeHtml(s.service_description)}">${escapeHtml(s.service_description)}</span>
                        
                        ${s.is_flapping == 1 ? '<span class="pill pill-warn">플래핑 억제</span>' : ''}
                    </div>
                    <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
                        ${(s.notifications_enabled === 0 || s.notifications_enabled === '0') ? '<span class="pill pill-crit" style="font-size:9.5px;padding:1px 5px;" title="서비스 알람 비활성화">알람Off</span>' : ''}
                        ${(parseInt(s.scheduled_downtime_depth, 10) > 0) ? '<span class="pill pill-pending" style="font-size:9.5px;padding:1px 5px;" title="서비스 다운타임 중">다운타임</span>' : ''}
                        ${(s.problem_has_been_acknowledged == 1 || s.problem_has_been_acknowledged === '1') ? '<span class="pill" style="font-size:9.5px;padding:1px 5px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="담당자가 장애를 확인(ACK)하고 조치 중입니다">확인됨(ACK)</span>' : ''}
                        ${(s.active_checks_enabled === 0 || s.active_checks_enabled === '0') ? '<span class="pill pill-secondary" style="font-size:9.5px;padding:1px 5px;" title="능동 점검 비활성화">점검Off</span>' : ''}
                        <span class="pill-dot ${sPill}"><span class="status-dot"></span>${s.state}</span>
                        
                    </div>
                </div>
                ${isDetail ? renderHostgroupCheckMeta(s) : ''}
                <div class="service-output-badge font-mono ${isDetail ? 'service-output-detail' : 'truncate'}" style="${badgeStyle}" title="${escapeHtml(outputText)}">${escapeHtml(outputText)}</div>
                ${renderTargetMemoPreview(s)}
            </div>
        `;
    }).join('');
}

function renderOverviewGroupCheckbox(name) {
    const key = `hostgroup:${name}`;
    return `<input type="checkbox" class="custom-checkbox" aria-label="${escapeHtml(name)} 그룹 선택"
        data-host="${escapeHtml(name)}" data-target-key="${escapeHtml(key)}"
        ${AppState.selectedTargets.has(key) ? 'checked' : ''}
        onchange="toggleTargetSelection(this.dataset.targetKey, 'hostgroup', this.dataset.host, '', this.checked, false, false)">`;
}

function renderGroupMembersButton(name) {
    return `<button type="button" class="btn btn-secondary btn-sm" data-group="${escapeHtml(name)}"
        onclick="toggleHostgroupSelectAll(this.dataset.group)">소속 전체 선택</button>`;
}

function toggleHostgroupSelectAll(hgName) {
    const hg = hostgroupsCache.find(g => g.hostgroup_name === hgName);
    if (!hg?.hosts?.length) return;
    const targets = [];
    for (const host of hg.hosts) {
        targets.push({
            key: `host:${host.host_name}`,
            type: 'host',
            host_name: host.host_name,
            service_description: '',
            notifications_enabled: host.notifications_enabled,
            active_checks_enabled: host.active_checks_enabled
        });
        for (const service of host.services || []) {
            targets.push({
                key: `service:${host.host_name}:${service.service_description}`,
                type: 'service',
                host_name: host.host_name,
                service_description: service.service_description,
                notifications_enabled: service.notifications_enabled,
                active_checks_enabled: service.active_checks_enabled
            });
        }
    }

    applyTargetSelectionBatch(targets, !targets.every(target => AppState.selectedTargets.has(target.key)));
}

window.toggleHostAndAllServices = toggleHostAndAllServices;
/* =========================================================================
 * HOSTS VIEW
 * ========================================================================= */

function renderHostsStateNotice(state) {
    if (state === 'PROBLEMS') {
        return '<div style="margin-bottom:8px;padding:8px 12px;background:var(--status-warn-bg, #fff3cd);border:1px solid #ffc107;border-radius:8px;font-size:12px;color:var(--status-warn, #856404);"><strong>장애 호스트 (미처리 장애)</strong>: DOWN 또는 UNREACHABLE 상태 중 담당자 확인(Acknowledge) 또는 다운타임 예약이 되지 않아 즉각 조치가 필요한 목록입니다.</div>';
    }
    if (state === 'DOWN') {
        return '<div style="margin-bottom:8px;padding:8px 12px;background:var(--status-crit-bg, #fee2e2);border:1px solid #fca5a5;border-radius:8px;font-size:12px;color:var(--status-crit, #991b1b);"><strong>DOWN 호스트</strong>: 현재 점검/Ping 실패로 DOWN 판정된 모든 호스트를 표시합니다. (Acknowledge 확인 완료 또는 다운타임 예약 항목도 포함)</div>';
    }
    if (state === 'CHECK_OFF') {
        return '<div style="margin-bottom:8px;padding:8px 12px;background:var(--toss-card-hover, #f8fafc);border:1px solid var(--toss-border, #cbd5e1);border-radius:8px;font-size:12px;color:#334155;"><strong>점검 비활성화 호스트</strong>: Nagios 능동 모니터링 점검(Active Check)이 비활성화(OFF)된 호스트 목록입니다.</div>';
    }
    return '';
}

async function loadHostsView(silent = false) {
    const container = document.getElementById('view-hosts');
    const mayRender = beginViewRefresh(container, silent);
    const f = AppState.filters.hosts;
    const hasAdvFilters = !!(f.hostgroup || f.host || f.ip);

    const hgOptions = (AppState.cachedData.hostgroupsConfig || []).map(g =>
        `<option value="${escapeHtml(g.hostgroup_name)}" ${f.hostgroup === g.hostgroup_name ? 'selected' : ''}>${escapeHtml(g.hostgroup_name)} (${escapeHtml(g.alias || '')})</option>`
    ).join('');

    // Build scaffold only once to avoid flash
    if (!container.querySelector('.filter-bar')) {
        container.innerHTML = `
            <div class="filter-bar">
                <div class="segmented-control" id="hostStateFilter">
                    <button class="segment-btn ${f.state === 'ALL' ? 'active' : ''}" onclick="setHostsStateFilter('ALL')">전체</button>
                    <button class="segment-btn ${f.state === 'UP' ? 'active' : ''}" onclick="setHostsStateFilter('UP')">UP</button>
                    <button class="segment-btn ${f.state === 'DOWN' ? 'active' : ''}" onclick="setHostsStateFilter('DOWN')" title="DOWN: 체크 실패한 전체 호스트 (Ack·다운타임 포함)">DOWN</button>
                    <button class="segment-btn ${f.state === 'PROBLEMS' ? 'active' : ''}" onclick="setHostsStateFilter('PROBLEMS')" title="장애호스트: DOWN 중 Ack·다운타임이 없는 즉시 대응 필요 호스트">장애 호스트</button>
                    <button class="segment-btn ${f.state === 'CHECK_OFF' ? 'active' : ''}" onclick="setHostsStateFilter('CHECK_OFF')" title="점검 체크 비활성화된 호스트">점검 비활성화</button>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                    <select id="hostsAlarmFilterSelect" class="modal-input" style="height:32px; font-size:12px; padding:0 8px; width:auto; border-radius:8px;" onchange="setHostsAlarmFilter(this.value)" title="알림·점검 상태 필터">
                        <option value="" ${f.alarmFilter === '' ? 'selected' : ''}>알림·점검 상태 (전체)</option>
                        <option value="notif_off" ${f.alarmFilter === 'notif_off' ? 'selected' : ''}>알람 발송 비활성화 (OFF)</option>
                        <option value="downtime" ${f.alarmFilter === 'downtime' ? 'selected' : ''}>다운타임</option>
                        <option value="ack" ${f.alarmFilter === 'ack' ? 'selected' : ''}>장애 확인됨 (ACK)</option>
                        <option value="check_off" ${f.alarmFilter === 'check_off' ? 'selected' : ''}>점검 꺼짐</option>
                    </select>
                    <div class="search-input-wrap">
                        <span class="search-icon">
                            <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                        </span>
                        <input type="text" id="hostsSearchInput" class="search-input" placeholder="호스트 이름, 별칭, IP 검색..."
                            value="${escapeHtml(f.search)}"
                            onkeydown="if(event.key==='Enter') applyHostsSearch()">
                    </div>
                    <button class="btn btn-primary btn-sm" onclick="applyHostsSearch()">검색</button>
                    <button class="btn ${f.showAdvanced || hasAdvFilters ? 'btn-primary' : 'btn-secondary'} btn-sm" id="hostsAdvToggleBtn" onclick="toggleHostsAdvancedFilter()">
                        상세 필터${hasAdvFilters ? ' (적용중)' : ''}
                    </button>
                    ${(f.search || hasAdvFilters || f.alarmFilter) ? '<button class="btn btn-secondary btn-sm" onclick="resetHostsAllFilters()" title="모든 검색 및 필터 초기화">초기화</button>' : ''}
                </div>
            </div>

            <!-- 호스트 상세 필터 패널 -->
            <div id="hostsAdvancedFilterPanel" style="display:${f.showAdvanced ? 'block' : 'none'}; background:var(--toss-card-hover, #f8fafc); border:1px solid var(--toss-border, #e2e8f0); border-radius:10px; padding:12px 16px; margin-bottom:14px;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                    <span style="font-size:12.5px;font-weight:700;color:var(--toss-text-main);">호스트 상세 필터링</span>
                    <span class="text-xs text-sub">호스트그룹, 호스트명, IP 주소를 개별 지정하여 검색합니다.</span>
                </div>
                <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="text-xs text-sub font-semibold">호스트그룹:</span>
                        <input type="text" id="hostsAdvHgInput" list="hostsHgDatalist" class="search-input" style="height:32px;font-size:12px;width:180px;" placeholder="그룹명 키워드 / 선택..." value="${escapeHtml(f.hostgroup || '')}" onkeydown="if(event.key==='Enter') applyHostsAdvancedFilter()">
                        <datalist id="hostsHgDatalist">
                            ${(AppState.cachedData.hostgroupsConfig || []).map(g => `<option value="${escapeHtml(g.hostgroup_name)}">${escapeHtml(g.alias || '')}</option>`).join('')}
                        </datalist>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="text-xs text-sub font-semibold">호스트:</span>
                        <input type="text" id="hostsAdvHostInput" class="search-input" style="height:32px;font-size:12px;width:160px;" placeholder="호스트명/별칭 키워드..." value="${escapeHtml(f.host || '')}" onkeydown="if(event.key==='Enter') applyHostsAdvancedFilter()">
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        <span class="text-xs text-sub font-semibold">IP 주소:</span>
                        <input type="text" id="hostsAdvIpInput" class="search-input" style="height:32px;font-size:12px;width:140px;" placeholder="IP 주소 키워드..." value="${escapeHtml(f.ip || '')}" onkeydown="if(event.key==='Enter') applyHostsAdvancedFilter()">
                    </div>
                    <button class="btn btn-primary btn-sm" onclick="applyHostsAdvancedFilter()">필터 적용</button>
                    <button class="btn btn-secondary btn-sm" onclick="resetHostsAllFilters()">필터 초기화</button>
                </div>
            </div>

            <div id="hostsStateNotice">${renderHostsStateNotice(f.state)}</div>
            <div class="toss-card">
                <div class="toss-card-header">
                    <div class="toss-card-title">
                        <span>호스트 목록</span>
                    </div>
                    <div id="hostsTotalCount" class="text-sub font-semibold" style="font-size: 13px;"></div>
                </div>
                <div class="toss-table-wrap">
                    <table class="toss-table">
                        <thead>
                            <tr>
                                <th style="width: 40px;"><input type="checkbox" class="custom-checkbox" data-select-all="host" aria-label="표시된 호스트 모두 선택" onchange="selectAllVisibleInView('host')"></th>
                                <th>호스트그룹</th>
                                <th>호스트 이름</th>
                                <th>IP 주소</th>
                                <th>상태</th>
                                <th>지속 시간</th>
                                <th>마지막 점검</th>
                                <th>알림·점검 상태</th>
                                <th>상태 정보</th>
                            </tr>
                        </thead>
                        <tbody id="hostsTableBody">
                            <tr><td colspan="9" class="text-center p-8 text-muted">호스트 데이터 로딩 중...</td></tr>
                        </tbody>
                    </table>
                </div>
                <div class="toss-card-body" id="hostsPagination"></div>
            </div>
        `;
    } else {
        // Update filter buttons only
        document.querySelectorAll('#hostStateFilter .segment-btn').forEach((btn, i) => {
            const states = ['ALL','UP','DOWN','PROBLEMS'];
            btn.classList.toggle('active', states[i] === f.state);
        });
        const afSel = document.getElementById('hostsAlarmFilterSelect');
        if (afSel) afSel.value = f.alarmFilter || '';
        const noticeEl = document.getElementById('hostsStateNotice');
        if (noticeEl) noticeEl.innerHTML = renderHostsStateNotice(f.state);
        const advPanel = document.getElementById('hostsAdvancedFilterPanel');
        if (advPanel) advPanel.style.display = f.showAdvanced ? 'block' : 'none';
        const advBtn = document.getElementById('hostsAdvToggleBtn');
        if (advBtn) {
            advBtn.className = `btn ${f.showAdvanced || hasAdvFilters ? 'btn-primary' : 'btn-secondary'} btn-sm`;
            advBtn.textContent = `상세 필터${hasAdvFilters ? ' (적용중)' : ''}`;
        }
        if (!silent) document.getElementById('hostsTableBody').innerHTML =
            '<tr><td colspan="9" class="text-center p-6 text-muted">로딩 중...</td></tr>';
    }

    try {
        const query = new URLSearchParams({
            action: 'hosts',
            page: f.page,
            limit: f.limit,
            state: f.state,
            search: f.search,
            hostgroup: f.hostgroup || '',
            host: f.host || '',
            exact_host: f.exactTarget ? f.host : '',
            ip: f.ip || '',
            alarm_filter: f.alarmFilter || ''
        });
        const res = await fetch(`api.php?${query.toString()}`);
        const json = await res.json();
        if (!mayRender()) return;
        if (!json.success) return;

        renderHostsTable(json);
    } catch (e) {
        if (!mayRender() || silent) return;
        document.getElementById('hostsTableBody').innerHTML = `
            <tr><td colspan="9" class="text-center p-6 text-red-600">오류 발생: ${e.message}</td></tr>
        `;
    }
}

function setHostsStateFilter(state) {
    clearAllSelections();
    AppState.filters.hosts.state = state;
    AppState.filters.hosts.page = 1;
    loadHostsView();
}

function setHostsAlarmFilter(val) {
    clearAllSelections();
    AppState.filters.hosts.alarmFilter = val;
    AppState.filters.hosts.page = 1;
    loadHostsView();
}

function toggleHostsAdvancedFilter() {
    AppState.filters.hosts.showAdvanced = !AppState.filters.hosts.showAdvanced;
    const panel = document.getElementById('hostsAdvancedFilterPanel');
    if (panel) {
        panel.style.display = AppState.filters.hosts.showAdvanced ? 'block' : 'none';
    }
    const btn = document.getElementById('hostsAdvToggleBtn');
    if (btn) {
        const hasAdv = !!(AppState.filters.hosts.hostgroup || AppState.filters.hosts.host || AppState.filters.hosts.ip);
        btn.className = `btn ${AppState.filters.hosts.showAdvanced || hasAdv ? 'btn-primary' : 'btn-secondary'} btn-sm`;
    }
}

function applyHostsAdvancedFilter() {
    clearAllSelections();
    AppState.filters.hosts.exactTarget = false;
    clearScheduleTargetLink();
    const hgIn = document.getElementById('hostsAdvHgInput');
    const hostIn = document.getElementById('hostsAdvHostInput');
    const ipIn = document.getElementById('hostsAdvIpInput');

    AppState.filters.hosts.hostgroup = (hgIn ? hgIn.value : '').trim();
    AppState.filters.hosts.host = (hostIn ? hostIn.value : '').trim();
    AppState.filters.hosts.ip = (ipIn ? ipIn.value : '').trim();
    AppState.filters.hosts.page = 1;
    loadHostsView();
}

function resetHostsAllFilters() {
    clearAllSelections();
    AppState.filters.hosts.exactTarget = false;
    clearScheduleTargetLink();
    AppState.filters.hosts.search = '';
    AppState.filters.hosts.hostgroup = '';
    AppState.filters.hosts.host = '';
    AppState.filters.hosts.ip = '';
    AppState.filters.hosts.alarmFilter = '';
    AppState.filters.hosts.page = 1;
    const sIn = document.getElementById('hostsSearchInput');
    if (sIn) sIn.value = '';
    const afSel = document.getElementById('hostsAlarmFilterSelect');
    if (afSel) afSel.value = '';
    const hgIn = document.getElementById('hostsAdvHgInput');
    if (hgIn) hgIn.value = '';
    const hostIn = document.getElementById('hostsAdvHostInput');
    if (hostIn) hostIn.value = '';
    const ipIn = document.getElementById('hostsAdvIpInput');
    if (ipIn) ipIn.value = '';
    loadHostsView();
}

let hostSearchTimeout = null;
function debounceHostsSearch(val) {
    // Store draft only; search on button/Enter
    AppState.filters.hosts._draft = val;
}

function applyHostsSearch() {
    const input = document.getElementById('hostsSearchInput');
    clearAllSelections();
    AppState.filters.hosts.search = (input ? input.value : AppState.filters.hosts._draft || '').trim();
    AppState.filters.hosts.page = 1;
    loadHostsView();
}

function renderHostsTable(json) {
    const tbody = document.getElementById('hostsTableBody');
    const totalEl = document.getElementById('hostsTotalCount');
    if (totalEl) totalEl.textContent = `총 ${json.total.toLocaleString()}개 호스트`;

    if (json.hosts && Array.isArray(json.hosts)) {
        json.hosts.forEach(h => {
            const sc = (h.services_count)
                ? ((h.services_count.ok || 0) + (h.services_count.warning || 0) + (h.services_count.critical || 0) + (h.services_count.unknown || 0))
                : (h.services ? h.services.length : 0);
            registerHostServiceCount(h.host_name, sc);
        });
    }

    if (!json.hosts || json.hosts.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center p-8 text-muted">일치하는 호스트가 없습니다.</td></tr>`;
        return;
    }

    tbody.innerHTML = json.hosts.map(h => {
        const key = `host:${h.host_name}`;
        const isChecked = AppState.selectedTargets.has(key);
        const isUp = h.state === 'UP';
        const isDown = h.state === 'DOWN';
        const pillClass = isUp ? 'pill-up' : isDown ? 'pill-down' : 'pill-unreachable';
        const rowStyle = isChecked ? 'background:var(--toss-blue-light,#eff6ff);' : '';

        return `
            <tr class="selectable-row" data-status-accent="${monitoredStatusAccent(h, true)}" style="${rowStyle}cursor:pointer;"
                onclick="rowToggleHost(event, '${key}', 'host', '${escapeHtml(h.host_name)}', ${h.notifications_enabled})">
                <td onclick="event.stopPropagation()">
                    <input type="checkbox" class="custom-checkbox" data-select-type="host" aria-label="${escapeHtml(h.host_name)} 선택"
                        data-target-key="${key}" data-host="${escapeHtml(h.host_name)}" data-notifications-enabled="${h.notifications_enabled}" data-active-checks-enabled="${h.active_checks_enabled}" ${isChecked ? 'checked' : ''}
                        onchange="toggleTargetSelection('${key}', 'host', '${escapeHtml(h.host_name)}', '', this.checked, ${h.notifications_enabled}, ${h.active_checks_enabled}); highlightRow(this)">
                </td>
                <td style="max-width: 170px;">
                    ${renderHostgroupLinks(h)}
                </td>
                <td>
                    <button type="button" class="config-name-link font-bold" data-name="${escapeHtml(h.host_name)}" onclick="event.stopPropagation(); openHostConfigDrawer(this.dataset.name)">${escapeHtml(h.host_name)}</button>
                    
                    <div class="text-sub font-mono" style="font-size: 11px;">${escapeHtml(h.alias || '')}</div>
                </td>
                <td class="font-mono text-sm">${escapeHtml(h.address || '-')}</td>
                <td>
                    <div class="status-cell-badges">
                        <span class="pill ${pillClass}">${h.state}</span>
                        ${h.services_count?.critical > 0 ? `<span class="pill pill-crit">서비스 CRIT ${h.services_count.critical}</span>` : ''}
                        ${h.services_count?.warning > 0 ? `<span class="pill pill-warn">서비스 WARN ${h.services_count.warning}</span>` : ''}
                        ${h.services_count?.unknown > 0 ? `<span class="pill pill-unknown">서비스 UNKNOWN ${h.services_count.unknown}</span>` : ''}
                    </div>
                </td>
                <td>${h.duration_str}</td>
                <td class="text-sub font-mono" style="font-size: 12px;">${h.last_check_str}</td>
                <td>
                    <div style="display:flex;align-items:center;gap:3px;flex-wrap:wrap;">
                        ${h.notifications_enabled == 1 ? '<span class="pill pill-ok" style="font-size:10px;">알람On</span>' : '<span class="pill pill-crit" style="font-size:10px;" title="알람 발송 비활성화">알람Off</span>'}
                        ${(h.scheduled_downtime_depth && h.scheduled_downtime_depth > 0) ? '<span class="pill pill-downtime" style="font-size:10px;" title="다운타임 중">다운타임</span>' : ''}
                        ${(h.problem_has_been_acknowledged == 1 || h.problem_has_been_acknowledged === '1') ? '<span class="pill" style="font-size:10px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="담당자가 장애를 확인(ACK)하고 조치 중입니다">확인됨(ACK)</span>' : ''}
                        ${(h.active_checks_enabled === 0 || h.active_checks_enabled === '0') ? '<span class="pill pill-secondary" style="font-size:10px;" title="능동 점검 비활성화">점검Off</span>' : ''}
                    </div>
                </td>
                <td style="max-width: 320px;"><div class="check-output-line truncate" title="${escapeHtml(h.plugin_output)}">${escapeHtml(h.plugin_output || '-')}</div>${renderTargetMemoPreview(h)}</td>
            </tr>
        `;
    }).join('');

    renderPagination('hostsPagination', json.page, json.total_pages, (p) => {
        clearAllSelections();
        AppState.filters.hosts.page = p;
        loadHostsView();
    });
}

function rowToggleHost(event, key, type, hostName, serviceDesc = '', notifEnabled = null) {
    const cb = event.currentTarget.querySelector('input[type="checkbox"]');
    if (!cb) return;
    const newVal = !cb.checked;
    cb.checked = newVal;
    toggleTargetSelection(key, type, hostName, serviceDesc, newVal, notifEnabled);
    highlightRow(cb);
}

function highlightRow(cb) {
    const tr = cb.closest('tr');
    if (tr) tr.style.background = cb.checked ? 'var(--toss-blue-light,#eff6ff)' : '';
}

/* =========================================================================
 * SERVICES VIEW
 * ========================================================================= */

async function loadServicesView(silent = false) {
    const container = document.getElementById('view-services');
    const mayRender = beginViewRefresh(container, silent);
    const f = AppState.filters.services;
    const hasAdvFilters = !!(f.hostgroup || f.host || f.service);

    const hgOptions = (AppState.cachedData.hostgroupsConfig || []).map(g =>
        `<option value="${escapeHtml(g.hostgroup_name)}" ${f.hostgroup === g.hostgroup_name ? 'selected' : ''}>${escapeHtml(g.hostgroup_name)} (${escapeHtml(g.alias || '')})</option>`
    ).join('');

    if (!silent || !container.querySelector('.filter-bar')) container.innerHTML = `
        <div class="filter-bar">
            <div class="segmented-control">
                <button class="segment-btn ${f.state === 'ALL' ? 'active' : ''}" onclick="setServicesStateFilter('ALL')">전체</button>
                <button class="segment-btn ${f.state === 'OK' ? 'active' : ''}" onclick="setServicesStateFilter('OK')">OK</button>
                <button class="segment-btn ${f.state === 'WARNING' ? 'active' : ''}" onclick="setServicesStateFilter('WARNING')">WARNING</button>
                <button class="segment-btn ${f.state === 'CRITICAL' ? 'active' : ''}" onclick="setServicesStateFilter('CRITICAL')">CRITICAL</button>
                <button class="segment-btn ${f.state === 'UNHANDLED' ? 'active' : ''}" onclick="setServicesStateFilter('UNHANDLED')" title="비정상 상태이면서 담당자 Acknowledge 또는 다운타임 예약이 없는 서비스 (즉시 조치 필요)">미확인 장애</button>
                <button class="segment-btn ${f.state === 'CHECK_OFF' ? 'active' : ''}" onclick="setServicesStateFilter('CHECK_OFF')" title="점검 체크 비활성화된 서비스">점검 비활성화</button>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <select id="svcsAlarmFilterSelect" class="modal-input" style="height:32px; font-size:12px; padding:0 8px; width:auto; border-radius:8px;" onchange="setServicesAlarmFilter(this.value)" title="알림·점검 상태 필터">
                    <option value="" ${f.alarmFilter === '' ? 'selected' : ''}>알림·점검 상태 (전체)</option>
                    <option value="notif_off" ${f.alarmFilter === 'notif_off' ? 'selected' : ''}>알람 발송 비활성화 (OFF)</option>
                    <option value="downtime" ${f.alarmFilter === 'downtime' ? 'selected' : ''}>다운타임</option>
                    <option value="ack" ${f.alarmFilter === 'ack' ? 'selected' : ''}>장애 확인됨 (ACK)</option>
                    <option value="check_off" ${f.alarmFilter === 'check_off' ? 'selected' : ''}>점검 꺼짐</option>
                </select>
                <div class="search-input-wrap">
                    <span class="search-icon">
                        <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </span>
                    <input type="text" id="svcsSearchInput" class="search-input" placeholder="호스트, 서비스명, 메시지 검색..."
                        value="${escapeHtml(f.search)}"
                        onkeydown="if(event.key==='Enter') applyServicesSearch()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyServicesSearch()">검색</button>
                <button class="btn ${f.showAdvanced || hasAdvFilters ? 'btn-primary' : 'btn-secondary'} btn-sm" id="svcsAdvToggleBtn" onclick="toggleServicesAdvancedFilter()">
                    상세 필터${hasAdvFilters ? ' (적용중)' : ''}
                </button>
                ${(f.search || hasAdvFilters || f.alarmFilter) ? '<button class="btn btn-secondary btn-sm" onclick="resetServicesAllFilters()" title="모든 검색 및 필터 초기화">초기화</button>' : ''}
            </div>
        </div>

        <!-- 서비스 상세 필터 패널 -->
        <div id="servicesAdvancedFilterPanel" style="display:${f.showAdvanced ? 'block' : 'none'}; background:var(--toss-card-hover, #f8fafc); border:1px solid var(--toss-border, #e2e8f0); border-radius:10px; padding:12px 16px; margin-bottom:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                <span style="font-size:12.5px;font-weight:700;color:var(--toss-text-main);">서비스 상세 필터링</span>
                <span class="text-xs text-sub">호스트그룹, 특정 호스트명, 서비스명을 각각 명확하게 지정하여 필터링합니다.</span>
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:6px;">
                    <span class="text-xs text-sub font-semibold">호스트그룹:</span>
                    <input type="text" id="svcsAdvHgInput" list="svcsHgDatalist" class="search-input" style="height:32px;font-size:12px;width:180px;" placeholder="그룹명 키워드 / 선택..." value="${escapeHtml(f.hostgroup || '')}" onkeydown="if(event.key==='Enter') applyServicesAdvancedFilter()">
                    <datalist id="svcsHgDatalist">
                        ${(AppState.cachedData.hostgroupsConfig || []).map(g => `<option value="${escapeHtml(g.hostgroup_name)}">${escapeHtml(g.alias || '')}</option>`).join('')}
                    </datalist>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span class="text-xs text-sub font-semibold">호스트:</span>
                    <input type="text" id="svcsAdvHostInput" class="search-input" style="height:32px;font-size:12px;width:160px;" placeholder="호스트명/별칭 키워드..." value="${escapeHtml(f.host || '')}" onkeydown="if(event.key==='Enter') applyServicesAdvancedFilter()">
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span class="text-xs text-sub font-semibold">서비스명:</span>
                    <input type="text" id="svcsAdvServiceInput" class="search-input" style="height:32px;font-size:12px;width:180px;" placeholder="서비스명 키워드 (CPU, Disk)..." value="${escapeHtml(f.service || '')}" onkeydown="if(event.key==='Enter') applyServicesAdvancedFilter()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyServicesAdvancedFilter()">필터 적용</button>
                <button class="btn btn-secondary btn-sm" onclick="resetServicesAllFilters()">필터 초기화</button>
            </div>
        </div>

        ${f.state === 'UNHANDLED' ? '<div style="margin-bottom:8px;padding:8px 12px;background:var(--status-warn-bg, #fff3cd);border:1px solid #ffc107;border-radius:8px;font-size:12px;color:var(--status-warn, #856404);"><strong>미확인 장애</strong>: CRITICAL/WARNING 상태 중 담당자 Acknowledge 미완료이고 다운타임 미예약 항목 — 즉각 조치가 필요한 목록입니다.</div>' : (f.state === 'CRITICAL' ? '<div style="margin-bottom:8px;padding:8px 12px;background:var(--status-crit-bg, #fee2e2);border:1px solid #fca5a5;border-radius:8px;font-size:12px;color:var(--status-crit, #991b1b);"><strong>CRITICAL</strong>: 현재 CRITICAL 상태인 모든 서비스를 표시합니다. Acknowledge 또는 다운타임 예약된 항목도 포함됩니다.</div>' : '')}

        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>서비스 목록</span>
                </div>
                <div id="servicesTotalCount" class="text-sub font-semibold" style="font-size: 13px;"></div>
            </div>
            <div class="toss-table-wrap">
                <table class="toss-table">
                    <thead>
                        <tr>
                            <th style="width: 40px;"><input type="checkbox" class="custom-checkbox" data-select-all="service" aria-label="표시된 서비스 모두 선택" onchange="selectAllVisibleInView('service')"></th>
                            <th>호스트그룹</th>
                            <th>호스트</th>
                            <th>서비스명</th>
                            <th>상태</th>
                            <th>시도</th>
                            <th>지속 시간</th>
                            <th>마지막 점검</th>
                            <th>상태 정보</th>
                        </tr>
                    </thead>
                    <tbody id="servicesTableBody">
                        <tr><td colspan="9" class="text-center p-8 text-muted">서비스 데이터 로딩 중...</td></tr>
                    </tbody>
                </table>
            </div>
            <div class="toss-card-body" id="servicesPagination"></div>
        </div>
    `;

    try {
        const query = new URLSearchParams({
            action: 'services',
            page: f.page,
            limit: f.limit,
            state: f.state,
            search: f.search,
            host: f.host || '',
            exact_host: f.exactTarget ? f.host : '',
            exact_service: f.exactTarget ? f.service : '',
            service: f.service || '',
            hostgroup: f.hostgroup || '',
            alarm_filter: f.alarmFilter || ''
        });
        const res = await fetch(`api.php?${query.toString()}`);
        const json = await res.json();
        if (!mayRender()) return;
        if (!json.success) return;

        renderServicesTable(json);
        loadServiceDowntimes();
    } catch (e) {
        if (!mayRender() || silent) return;
        document.getElementById('servicesTableBody').innerHTML = `
            <tr><td colspan="9" class="text-center p-6 text-red-600">오류 발생: ${e.message}</td></tr>
        `;
    }
}

function setServicesStateFilter(state) {
    clearAllSelections();
    AppState.filters.services.state = state;
    AppState.filters.services.page = 1;
    loadServicesView();
}

function setServicesAlarmFilter(val) {
    clearAllSelections();
    AppState.filters.services.alarmFilter = val;
    AppState.filters.services.page = 1;
    loadServicesView();
}

function toggleServicesAdvancedFilter() {
    AppState.filters.services.showAdvanced = !AppState.filters.services.showAdvanced;
    const panel = document.getElementById('servicesAdvancedFilterPanel');
    if (panel) {
        panel.style.display = AppState.filters.services.showAdvanced ? 'block' : 'none';
    }
    const btn = document.getElementById('svcsAdvToggleBtn');
    if (btn) {
        const hasAdv = !!(AppState.filters.services.hostgroup || AppState.filters.services.host || AppState.filters.services.service);
        btn.className = `btn ${AppState.filters.services.showAdvanced || hasAdv ? 'btn-primary' : 'btn-secondary'} btn-sm`;
    }
}

function applyServicesAdvancedFilter() {
    clearAllSelections();
    AppState.filters.services.exactTarget = false;
    clearScheduleTargetLink();
    const hgIn = document.getElementById('svcsAdvHgInput');
    const hostIn = document.getElementById('svcsAdvHostInput');
    const svcIn = document.getElementById('svcsAdvServiceInput');

    AppState.filters.services.hostgroup = (hgIn ? hgIn.value : '').trim();
    AppState.filters.services.host = (hostIn ? hostIn.value : '').trim();
    AppState.filters.services.service = (svcIn ? svcIn.value : '').trim();
    AppState.filters.services.page = 1;
    loadServicesView();
}

function resetServicesAllFilters() {
    clearAllSelections();
    AppState.filters.services.exactTarget = false;
    clearScheduleTargetLink();
    AppState.filters.services.search = '';
    AppState.filters.services.hostgroup = '';
    AppState.filters.services.host = '';
    AppState.filters.services.service = '';
    AppState.filters.services.alarmFilter = '';
    AppState.filters.services.page = 1;
    const sIn = document.getElementById('svcsSearchInput');
    if (sIn) sIn.value = '';
    const afSel = document.getElementById('svcsAlarmFilterSelect');
    if (afSel) afSel.value = '';
    const hgIn = document.getElementById('svcsAdvHgInput');
    if (hgIn) hgIn.value = '';
    const hostIn = document.getElementById('svcsAdvHostInput');
    if (hostIn) hostIn.value = '';
    const svcIn = document.getElementById('svcsAdvServiceInput');
    if (svcIn) svcIn.value = '';
    loadServicesView();
}

let svcSearchTimeout = null;
function debounceServicesSearch(val) {
    AppState.filters.services._draft = val;
}

function applyServicesSearch() {
    const input = document.getElementById('svcsSearchInput');
    clearAllSelections();
    AppState.filters.services.search = (input ? input.value : AppState.filters.services._draft || '').trim();
    AppState.filters.services.page = 1;
    loadServicesView();
}

function renderServicesTable(json) {
    const tbody = document.getElementById('servicesTableBody');
    const totalEl = document.getElementById('servicesTotalCount');
    if (totalEl) totalEl.textContent = `총 ${json.total.toLocaleString()}개 서비스`;

    if (!json.services || json.services.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="text-center p-8 text-muted">일치하는 서비스가 없습니다.</td></tr>`;
        return;
    }

    tbody.innerHTML = json.services.map(s => {
        const key = `service:${s.host_name}:${s.service_description}`;
        const isChecked = AppState.selectedTargets.has(key);
        let pillClass = 'pill-ok';
        if (s.state === 'WARNING') pillClass = 'pill-warn';
        else if (s.state === 'CRITICAL') pillClass = 'pill-crit';
        else if (s.state === 'UNKNOWN') pillClass = 'pill-unknown';
        const rowStyle = isChecked ? 'background:var(--toss-blue-light,#eff6ff);' : '';

        return `
            <tr class="selectable-row" data-status-accent="${monitoredStatusAccent(s)}" style="${rowStyle}cursor:pointer;"
                onclick="rowToggleService(event)">
                <td onclick="event.stopPropagation()">
                    <input type="checkbox" class="custom-checkbox" data-select-type="service" aria-label="${escapeHtml(s.service_description)} 선택"
                        data-target-key="${escapeHtml(key)}" data-host="${escapeHtml(s.host_name)}"
                        data-service="${escapeHtml(s.service_description)}" data-notifications-enabled="${s.notifications_enabled}" data-active-checks-enabled="${s.active_checks_enabled}" ${isChecked ? 'checked' : ''}
                        onchange="selectServiceRow(this)">
                </td>
                <td style="max-width: 170px;">
                    ${renderHostgroupLinks(s)}
                </td>
                <td class="font-bold">${escapeHtml(s.host_name)} ${renderTargetMemoPreview({host_name: s.host_name, memos: s.host_memos})}</td>
                <td style="min-width: 170px;">
                    <button type="button" class="config-name-link font-semibold" data-host="${escapeHtml(s.host_name)}" data-name="${escapeHtml(s.service_description)}" onclick="event.stopPropagation(); openHostConfigDrawer(this.dataset.host, this.dataset.name)">${escapeHtml(s.service_description)}</button>
                    
                    ${s.is_flapping == 1 ? '<span class="pill pill-warn">플래핑 억제</span>' : ''}
                </td>
                <td>
                    <span class="pill ${pillClass}">${s.state}</span>
                    ${(() => {
                        const badges = [];
                        if (s.notifications_enabled === 0 || s.notifications_enabled === '0') {
                            badges.push('<span class="pill pill-crit" style="font-size:9.5px;padding:1px 4px;" title="알람 발송 비활성화">알람Off</span>');
                        }
                        if (s.scheduled_downtime_depth && parseInt(s.scheduled_downtime_depth, 10) > 0) {
                            badges.push('<span class="pill pill-downtime" style="font-size:9.5px;padding:1px 4px;" title="다운타임 중">다운타임</span>');
                        }
                        if (s.problem_has_been_acknowledged == 1 || s.problem_has_been_acknowledged === '1') {
                            badges.push('<span class="pill" style="font-size:9.5px;padding:1px 4px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="담당자가 장애를 확인(ACK)하고 조치 중입니다">확인됨(ACK)</span>');
                        }
                        if (s.active_checks_enabled === 0 || s.active_checks_enabled === '0') {
                            badges.push('<span class="pill pill-secondary" style="font-size:9.5px;padding:1px 4px;" title="능동 점검 비활성화">점검Off</span>');
                        }
                        return badges.length > 0 ? `<div style="display:flex;gap:2px;margin-top:3px;flex-wrap:wrap;">${badges.join('')}</div>` : '';
                    })()}
                </td>
                <td>${s.current_attempt}/${s.max_attempts}</td>
                <td>${s.duration_str}</td>
                <td class="text-sub font-mono" style="font-size: 12px;">${s.last_check_str}</td>
                <td style="word-break: break-all; min-width: 280px;"><div class="check-output-line" title="${escapeHtml(s.plugin_output)}">${escapeHtml(s.plugin_output || '-')}</div>${renderTargetMemoPreview(s)}</td>
            </tr>
        `;
    }).join('');

    renderPagination('servicesPagination', json.page, json.total_pages, (p) => {
        clearAllSelections();
        AppState.filters.services.page = p;
        loadServicesView();
    });
}

function rowToggleService(event) {
    const input = event.currentTarget.querySelector('input[data-service]');
    if (!input) return;
    input.checked = !input.checked;
    selectServiceRow(input);
}

function selectServiceRow(input) {
    const { targetKey, host, service, notificationsEnabled, activeChecksEnabled } = input.dataset;
    toggleTargetSelection(targetKey, 'service', host, service, input.checked, notificationsEnabled, activeChecksEnabled);
    highlightRow(input);
}
/* =========================================================================
 * PROBLEMS VIEW (전체 이슈 현황)
 * ========================================================================= */

async function loadProblemsView(silent = false) {
    const container = document.getElementById('view-problems');
    const mayRender = beginViewRefresh(container, silent);
    const f = AppState.filters.problems;
    const hasAdvFilters = !!(f.hostgroup || f.host || f.service);

    const descriptions = {
        unhandled: '재확인 중(SOFT), 알림·점검 비활성화, 다운타임, ACK, 플래핑을 제외한 <strong>미처리 HARD 장애</strong>',
        all: '정상(OK/PENDING)을 제외한 <strong>모든 호스트 및 서비스 장애 현황</strong>',
        notif_off: '알람이 비활성화(알람Off)되어 있어 담당자에게 통보되지 않는 <strong>알람 비활성화 장애</strong>',
        downtime: '다운타임 중이라 알림 발송이 일시 중단된 <strong>장애</strong>',
        ack: '담당자가 장애 인지 및 확인(ACK)을 완료하여 조치 진행 중인 <strong>장애 확인(ACK) 목록</strong>',
        check_off: '모니터링 능동 점검이 중지된 <strong>점검 비활성화(체크Off) 항목</strong>'
    };

    if (!silent || !container.querySelector('.filter-bar')) container.innerHTML = `
        <div class="filter-bar" style="flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between;">
            <div class="segmented-control" id="problemsHandledControl">
                <button class="segment-btn ${f.handled === 'unhandled' ? 'active' : ''}" onclick="setProblemsHandledFilter('unhandled')" title="미처리 HARD 장애">
                    미처리 장애
                </button>
                <button class="segment-btn ${f.handled === 'all' ? 'active' : ''}" onclick="setProblemsHandledFilter('all')" title="전체 장애 현황">
                    전체 장애
                </button>
                <button class="segment-btn ${f.handled === 'notif_off' ? 'active' : ''}" onclick="setProblemsHandledFilter('notif_off')" title="알람 비활성화(알람Off) 항목">
                    알람 비활성화
                </button>
                <button class="segment-btn ${f.handled === 'downtime' ? 'active' : ''}" onclick="setProblemsHandledFilter('downtime')" title="다운타임 적용 항목">
                    다운타임
                </button>
                <button class="segment-btn ${f.handled === 'ack' ? 'active' : ''}" onclick="setProblemsHandledFilter('ack')" title="장애 확인(ACK) 조치 중 항목">
                    장애 확인(ACK)
                </button>
                <button class="segment-btn ${f.handled === 'check_off' ? 'active' : ''}" onclick="setProblemsHandledFilter('check_off')" title="점검 체크 비활성화(체크Off) 항목">
                    점검 비활성화
                </button>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <div class="search-input-wrap">
                    <span class="search-icon">
                        <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </span>
                    <input type="text" id="problemsSearchInput" class="search-input" placeholder="호스트, 서비스, 그룹, 장애내용 검색..."
                        value="${escapeHtml(f.search || '')}"
                        onkeydown="if(event.key==='Enter') applyProblemsSearch()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyProblemsSearch()">검색</button>
                <button class="btn ${f.showAdvanced || hasAdvFilters ? 'btn-primary' : 'btn-secondary'} btn-sm" id="problemsAdvToggleBtn" onclick="toggleProblemsAdvancedFilter()">
                    상세 필터${hasAdvFilters ? ' (적용중)' : ''}
                </button>
                ${(f.search || hasAdvFilters) ? '<button class="btn btn-secondary btn-sm" onclick="resetProblemsAllFilters()" title="검색 및 필터 초기화">초기화</button>' : ''}
            </div>
        </div>

        <!-- 상세 필터 패널 -->
        <div id="problemsAdvancedFilterPanel" style="display:${f.showAdvanced ? 'block' : 'none'}; background:var(--toss-card-hover, #f8fafc); border:1px solid var(--toss-border, #e2e8f0); border-radius:10px; padding:12px 16px; margin-bottom:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                <span style="font-size:12.5px;font-weight:700;color:var(--toss-text-main);">이슈 상세 필터링</span>
                <span class="text-xs text-sub">호스트그룹, 호스트명, 서비스명을 개별 지정하여 장애를 필터링합니다.</span>
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:6px;">
                    <span class="text-xs text-sub font-semibold">호스트그룹:</span>
                    <input type="text" id="problemsAdvHgInput" list="problemsHgDatalist" class="search-input" style="height:32px;font-size:12px;width:180px;" placeholder="그룹명 키워드 / 선택..." value="${escapeHtml(f.hostgroup || '')}" onkeydown="if(event.key==='Enter') applyProblemsAdvancedFilter()">
                    <datalist id="problemsHgDatalist">
                        ${(AppState.cachedData.hostgroupsConfig || []).map(g => `<option value="${escapeHtml(g.hostgroup_name)}">${escapeHtml(g.alias || '')}</option>`).join('')}
                    </datalist>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span class="text-xs text-sub font-semibold">호스트:</span>
                    <input type="text" id="problemsAdvHostInput" class="search-input" style="height:32px;font-size:12px;width:160px;" placeholder="호스트명/별칭 키워드..." value="${escapeHtml(f.host || '')}" onkeydown="if(event.key==='Enter') applyProblemsAdvancedFilter()">
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                    <span class="text-xs text-sub font-semibold">서비스:</span>
                    <input type="text" id="problemsAdvSvcInput" class="search-input" style="height:32px;font-size:12px;width:160px;" placeholder="서비스명 키워드..." value="${escapeHtml(f.service || '')}" onkeydown="if(event.key==='Enter') applyProblemsAdvancedFilter()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyProblemsAdvancedFilter()">필터 적용</button>
                <button class="btn btn-secondary btn-sm" onclick="resetProblemsAllFilters()">필터 초기화</button>
            </div>
        </div>

        <div style="margin-bottom: 10px; font-size: 12px; color: var(--toss-text-sub);">
            ${descriptions[f.handled] || ''}
        </div>

        <div id="problemsContent">
            <div class="toss-card p-8 text-center text-muted">이슈 현황 조회 중...</div>
        </div>
    `;

    try {
        const queryParams = new URLSearchParams({
            action: 'problems',
            handled: f.handled || 'unhandled'
        });
        if (f.search) queryParams.set('search', f.search);
        if (f.hostgroup) queryParams.set('hostgroup', f.hostgroup);
        if (f.host) queryParams.set('host', f.host);
        if (f.service) queryParams.set('service', f.service);

        const res = await fetch(`api.php?${queryParams.toString()}`);
        const json = await res.json();
        if (!mayRender()) return;
        if (!json.success) return;

        renderProblemsContent(json);
    } catch (e) {
        if (!mayRender() || silent) return;
        document.getElementById('problemsContent').innerHTML = `<div class="toss-card p-6 text-center text-red-600">오류: ${e.message}</div>`;
    }
}

function applyProblemsSearch() {
    const input = document.getElementById('problemsSearchInput');
    if (!input) return;
    clearAllSelections();
    AppState.filters.problems.search = input.value.trim();
    loadProblemsView();
}

function toggleProblemsAdvancedFilter() {
    AppState.filters.problems.showAdvanced = !AppState.filters.problems.showAdvanced;
    const panel = document.getElementById('problemsAdvancedFilterPanel');
    const btn = document.getElementById('problemsAdvToggleBtn');
    if (panel) {
        panel.style.display = AppState.filters.problems.showAdvanced ? 'block' : 'none';
    }
    if (btn) {
        const hasAdv = !!(AppState.filters.problems.hostgroup || AppState.filters.problems.host || AppState.filters.problems.service);
        btn.className = `btn ${AppState.filters.problems.showAdvanced || hasAdv ? 'btn-primary' : 'btn-secondary'} btn-sm`;
    }
}

function applyProblemsAdvancedFilter() {
    clearAllSelections();
    const hg = document.getElementById('problemsAdvHgInput');
    const h = document.getElementById('problemsAdvHostInput');
    const s = document.getElementById('problemsAdvSvcInput');

    AppState.filters.problems.hostgroup = hg ? hg.value.trim() : '';
    AppState.filters.problems.host = h ? h.value.trim() : '';
    AppState.filters.problems.service = s ? s.value.trim() : '';

    loadProblemsView();
}

function resetProblemsAllFilters() {
    clearAllSelections();
    AppState.filters.problems.search = '';
    AppState.filters.problems.hostgroup = '';
    AppState.filters.problems.host = '';
    AppState.filters.problems.service = '';
    loadProblemsView();
}

function setProblemsHandledFilter(h) {
    clearAllSelections();
    AppState.filters.problems.handled = h;
    loadProblemsView();
}

function renderProblemsContent(json) {
    const target = document.getElementById('problemsContent');
    const hosts = json.hosts || [];
    const services = json.services || [];
    const f = AppState.filters.problems;

    const emptyLabels = {
        unhandled: '현재 미처리 HARD 장애가 없습니다.',
        all: '현재 등록된 장애 항목이 없습니다.',
        notif_off: '현재 알람 비활성화 상태인 장애 항목이 없습니다.',
        downtime: '현재 다운타임 중인 장애이 없습니다.',
        ack: '현재 장애 확인(ACK) 처리된 항목이 없습니다.',
        check_off: '현재 점검 비활성화(체크Off) 상태인 장애 항목이 없습니다.'
    };

    if (hosts.length === 0 && services.length === 0) {
        target.innerHTML = `
            <div class="toss-card p-12 text-center">
                <div style="font-size: 16px; font-weight: 700; color: var(--status-ok);">${emptyLabels[f.handled] || '현재 장애가 없습니다.'}</div>
                <p class="mt-2 text-sub">모든 시스템이 설정된 상태를 유지하고 있습니다.</p>
            </div>
        `;
        return;
    }

    let html = '';

    if (hosts.length > 0) {
        html += `
            <div class="toss-card">
                <div class="toss-card-header">
                    <div class="toss-card-title" style="color:var(--status-crit);">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width:16px;height:16px;"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line></svg>
                        <span>호스트 장애 (${hosts.length}대)</span>
                    </div>
                </div>
                <div class="toss-table-wrap">
                    <table class="toss-table">
                        <thead>
                            <tr>
                                <th style="width: 40px;">선택</th>
                                <th>호스트그룹</th>
                                <th>호스트 이름</th>
                                <th>IP 주소</th>
                                <th>상태 / 배지</th>
                                <th>지속 시간</th>
                                <th>상태 정보</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${hosts.map(h => {
                                const key = `host:${h.host_name}`;
                                const isChecked = AppState.selectedTargets.has(key);
                                const hBadges = [];
                                if (h.notifications_enabled === 0 || h.notifications_enabled === '0')
                                    hBadges.push('<span class="pill pill-crit" style="font-size:10px;padding:1px 5px;" title="호스트 알람 발송 비활성화">알람Off</span>');
                                if (parseInt(h.scheduled_downtime_depth, 10) > 0)
                                    hBadges.push('<span class="pill pill-downtime" style="font-size:10px;padding:1px 5px;" title="다운타임 중">다운타임</span>');
                                if (h.problem_has_been_acknowledged == 1 || h.problem_has_been_acknowledged === '1')
                                    hBadges.push('<span class="pill" style="font-size:10px;padding:1px 5px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="담당자가 장애를 확인(ACK)하고 조치 중">확인됨(ACK)</span>');
                                if (h.active_checks_enabled === 0 || h.active_checks_enabled === '0')
                                    hBadges.push('<span class="pill pill-secondary" style="font-size:10px;padding:1px 5px;" title="능동 점검 비활성화">점검Off</span>');
                                return `
                                    <tr class="selectable-row" data-status-accent="${monitoredStatusAccent(h)}" style="${isChecked ? 'background:var(--toss-blue-light,#eff6ff);' : ''}cursor:pointer;"
                                        onclick="rowToggleHost(event, '${key}', 'host', '${escapeHtml(h.host_name)}')">
                                        <td onclick="event.stopPropagation()">
                                            <input type="checkbox" class="custom-checkbox" data-select-type="problem"
                                                data-target-key="${key}" data-host="${escapeHtml(h.host_name)}" data-notifications-enabled="${h.notifications_enabled}" data-active-checks-enabled="${h.active_checks_enabled}" ${isChecked ? 'checked' : ''} onchange="toggleTargetSelection('${key}', 'host', '${escapeHtml(h.host_name)}', '', this.checked, ${h.notifications_enabled}, ${h.active_checks_enabled}); highlightRow(this)">
                                        </td>
                                        <td style="max-width: 150px;">
                                            ${renderHostgroupLinks(h)}
                                        </td>
                                        <td class="font-bold">${escapeHtml(h.host_name)} </td>
                                        <td class="font-mono text-sm">${escapeHtml(h.address || '-')}</td>
                                        <td>
                                            <span class="pill pill-down">${h.state}</span>
                                            ${hBadges.length > 0 ? `<div style="display:flex;gap:2px;margin-top:3px;flex-wrap:wrap;">${hBadges.join('')}</div>` : ''}
                                        </td>
                                        <td>${h.duration_str}</td>
                                        <td style="max-width: 280px;"><div class="check-output-line truncate" title="${escapeHtml(h.plugin_output)}">${escapeHtml(h.plugin_output || '-')}</div>${renderTargetMemoPreview(h)}</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }

    if (services.length > 0) {
        html += `
            <div class="toss-card">
                <div class="toss-card-header">
                    <div class="toss-card-title" style="color:var(--status-crit);">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width:16px;height:16px;"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
                        <span>서비스 장애 (${services.length}건)</span>
                    </div>
                </div>
                <div class="toss-table-wrap">
                    <table class="toss-table">
                        <thead>
                            <tr>
                                <th style="width: 40px;">선택</th>
                                <th>호스트그룹</th>
                                <th>호스트</th>
                                <th>서비스명</th>
                                <th>상태 / 배지</th>
                                <th>시도</th>
                                <th>지속 시간</th>
                                <th>상태 정보</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${services.map(s => {
                                const key = `service:${s.host_name}:${s.service_description}`;
                                const isChecked = AppState.selectedTargets.has(key);
                                const pill = s.state === 'CRITICAL' ? 'pill-crit' : s.state === 'UNKNOWN' ? 'pill-unknown' : 'pill-warn';
                                const sBadges = [];
                                if (s.notifications_enabled === 0 || s.notifications_enabled === '0')
                                    sBadges.push('<span class="pill pill-crit" style="font-size:10px;padding:1px 5px;" title="알람 발송 비활성화">알람Off</span>');
                                if (parseInt(s.scheduled_downtime_depth, 10) > 0)
                                    sBadges.push('<span class="pill pill-downtime" style="font-size:10px;padding:1px 5px;" title="다운타임 중">다운타임</span>');
                                if (s.problem_has_been_acknowledged == 1 || s.problem_has_been_acknowledged === '1')
                                    sBadges.push('<span class="pill" style="font-size:10px;padding:1px 5px;background:var(--status-unknown-bg, #e0e7ff);color:var(--status-unknown, #4338ca);border:1px solid #c7d2fe;font-weight:600;" title="담당자가 장애를 확인(ACK)하고 조치 중">확인됨(ACK)</span>');
                                if (s.active_checks_enabled === 0 || s.active_checks_enabled === '0')
                                    sBadges.push('<span class="pill pill-secondary" style="font-size:10px;padding:1px 5px;" title="능동 점검 비활성화">점검Off</span>');
                                return `
                                    <tr class="selectable-row" data-status-accent="${monitoredStatusAccent(s)}" style="${isChecked ? 'background:var(--toss-blue-light,#eff6ff);' : ''}cursor:pointer;"
                                        onclick="rowToggleService(event)">
                                        <td onclick="event.stopPropagation()">
                                            <input type="checkbox" class="custom-checkbox" data-select-type="problem"
                                                data-target-key="${escapeHtml(key)}" data-host="${escapeHtml(s.host_name)}"
                                                data-service="${escapeHtml(s.service_description)}" data-notifications-enabled="${s.notifications_enabled}" data-active-checks-enabled="${s.active_checks_enabled}" ${isChecked ? 'checked' : ''} onchange="selectServiceRow(this)">
                                        </td>
                                        <td style="max-width: 150px;">
                                            ${renderHostgroupLinks(s)}
                                        </td>
                                        <td class="font-bold">${escapeHtml(s.host_name)}</td>
                                        <td style="min-width: 170px;">
                                            <div class="font-semibold text-blue-600">${escapeHtml(s.service_description)}</div>
                                            
                                            ${s.is_flapping == 1 ? '<span class="pill pill-warn">플래핑 억제</span>' : ''}
                                        </td>
                                        <td>
                                            <span class="pill ${pill}">${s.state}</span>
                                            ${sBadges.length > 0 ? `<div style="display:flex;gap:2px;margin-top:3px;flex-wrap:wrap;">${sBadges.join('')}</div>` : ''}
                                        </td>
                                        <td>${s.current_attempt}/${s.max_attempts}</td>
                                        <td>${s.duration_str}</td>
                                        <td style="max-width: 280px;"><div class="check-output-line truncate" title="${escapeHtml(s.plugin_output)}">${escapeHtml(s.plugin_output || '-')}</div>${renderTargetMemoPreview(s)}</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }

    target.innerHTML = html;
}
/* =========================================================================
 * DOWNTIMES & COMMENTS VIEW (Issue 10)
 * ========================================================================= */


/* =========================================================================
 * REQUIREMENT: DOWNTIMES & COMMENTS MANAGEMENT (다운타임 & 메모 관리)
 * ========================================================================= */

let dtCommentsCache = [];
let dtDowntimesCache = { host: [], service: [] };

function initDowntimesFilters() {
    if (!AppState.filters.downtimes) {
        AppState.filters.downtimes = {
            viewMode: 'all',
            commentType: 'all',
            commentHostgroup: '',
            commentHost: '',
            commentSearch: '',
            commentPage: 1,
            commentLimit: 20
        };
    }
}

async function loadDowntimesView(silent = false) {
    const container = document.getElementById('view-downtimes');
    if (!container || (silent && container.querySelector('tbody input:checked'))) return;
    const mayRender = beginViewRefresh(container, silent);
    initDowntimesFilters();
    const f = AppState.filters.downtimes;

    if (!silent && !container.querySelector('.filter-bar')) {
        const hgOptions = (AppState.cachedData.hostgroupsConfig || []).map(hg => {
            const hgName = hg.hostgroup_name || '';
            const hgAlias = hg.alias ? ` (${hg.alias})` : '';
            return `<option value="${escapeHtml(hgName)}" ${f.commentHostgroup === hgName ? 'selected' : ''}>${escapeHtml(hgName)}${escapeHtml(hgAlias)}</option>`;
        }).join('');

        container.innerHTML = `
            <div class="filter-bar" style="margin-bottom: 16px;">
                <div class="filter-group">
                    <div class="segmented-control" id="dtViewModeControl">
                        <button class="segment-btn ${f.viewMode === 'all' ? 'active' : ''}" onclick="setDtViewMode('all')">전체 모아보기</button>
                        <button class="segment-btn ${f.viewMode === 'downtimes' ? 'active' : ''}" onclick="setDtViewMode('downtimes')">다운타임만</button>
                        <button class="segment-btn ${f.viewMode === 'comments' ? 'active' : ''}" onclick="setDtViewMode('comments')">등록된 메모만</button>
                    </div>
                </div>
            </div>

            <!-- Card 1: Downtimes -->
            <div class="toss-card" id="dtDowntimesCard" style="display: ${f.viewMode === 'comments' ? 'none' : 'block'}; margin-bottom: 24px;">
                <div class="toss-card-header">
                    <div class="toss-card-title">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width:16px;height:16px;color:var(--toss-blue);"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                        <span>등록된 다운타임</span>
                    </div>
                    <span id="dtDowntimesTotalCount" class="text-sub font-semibold" style="font-size: 13px;"></span>
                </div>
                <div class="toss-table-wrap">
                    <table class="toss-table">
                        <thead>
                            <tr>
                                <th style="width:40px;"><input type="checkbox" class="custom-checkbox" aria-label="표시된 다운타임 모두 선택" onchange="selectDowntimeRows(this)"></th>
                                <th style="width: 80px;">구분</th>
                                <th style="width: 200px;">대상</th>
                                <th style="width: 140px;">호스트그룹</th>
                                <th style="width: 135px;">시작 시간</th>
                                <th style="width: 140px;">종료 시간</th>
                                <th style="width: 110px;">작성자</th>
                                <th>사유</th>
                            </tr>
                        </thead>
                        <tbody id="dtDowntimesTableBody">
                            <tr><td colspan="8" class="text-center p-8 text-muted">다운타임 데이터 로딩 중...</td></tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- Card 2: Comments & Memos with Host/Hostgroup/Search Filtering -->
            <div class="toss-card" id="dtCommentsCard" style="display: ${f.viewMode === 'downtimes' ? 'none' : 'block'};">
                <div class="toss-card-header" style="flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between;">
                    <div class="toss-card-title">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width:16px;height:16px;color:var(--toss-blue);"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
                        <span>등록된 코멘트 및 장애 인지 메모</span>
                        <span id="dtCommentsTotalCount" class="text-sub font-semibold" style="font-size: 13px; margin-left: 8px;"></span>
                    </div>
                </div>

                <!-- Integrated Filter Bar for Comments -->
                <div style="background: var(--toss-card-hover, #f8fafc); padding: 12px 16px; border-bottom: 1px solid var(--toss-border, #e2e8f0); display: flex; flex-wrap: wrap; gap: 10px; align-items: center;">
                    <!-- Hostgroup Filter -->
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="text-sub" style="font-size: 12px; font-weight: 600;">호스트그룹:</span>
                        <select id="dtCommentHgFilter" class="modal-input" style="width: 200px; padding: 5px 8px; font-size: 12px; height: 32px;" onchange="setDtCommentHgFilter(this.value)">
                            <option value="">전체 호스트그룹</option>
                            ${hgOptions}
                        </select>
                    </div>

                    <!-- Host Filter -->
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="text-sub" style="font-size: 12px; font-weight: 600;">호스트:</span>
                        <input type="text" id="dtCommentHostFilter" class="modal-input" style="width: 150px; padding: 5px 8px; font-size: 12px; height: 32px;" placeholder="호스트명 필터..." value="${escapeHtml(f.commentHost)}" oninput="debounceDtCommentHost(this.value)">
                    </div>

                    <!-- Type Filter -->
                    <div class="segmented-control" id="dtCommentTypeControl">
                        <button class="segment-btn ${f.commentType === 'all' ? 'active' : ''}" onclick="setDtCommentTypeFilter('all')">전체</button>
                        <button class="segment-btn ${f.commentType === 'host' ? 'active' : ''}" onclick="setDtCommentTypeFilter('host')">호스트</button>
                        <button class="segment-btn ${f.commentType === 'service' ? 'active' : ''}" onclick="setDtCommentTypeFilter('service')">서비스</button>
                    </div>

                    <!-- Keyword Search -->
                    <div class="search-input-wrap" style="flex: 1; min-width: 180px;">
                        <span class="search-icon">
                            <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                        </span>
                        <input type="text" id="dtCommentSearchInput" class="search-input" style="height: 32px; font-size: 12px;" placeholder="메모 내용, 작성자, 서비스명 검색..."
                            value="${escapeHtml(f.commentSearch)}"
                            oninput="debounceDtCommentSearch(this.value)"
                            onkeydown="if(event.key==='Enter') applyDtCommentSearch()">
                    </div>

                    <button class="btn btn-secondary btn-sm" onclick="resetDtCommentFilters()" title="필터 초기화" style="height: 32px;">초기화</button>
                </div>

                <div class="toss-table-wrap">
                    <table class="toss-table">
                        <thead>
                            <tr>
                                <th style="width:40px;"><input type="checkbox" class="custom-checkbox" aria-label="표시된 항목 모두 선택" onchange="selectDowntimeRows(this)"></th>
                                <th style="width: 70px;">구분</th>
                                <th style="width: 200px;">대상</th>
                                <th style="width: 140px;">호스트그룹</th>
                                <th style="width: 140px;">등록 일시</th>
                                <th style="width: 120px;">작성자</th>
                                <th>메모 내용</th>
                            </tr>
                        </thead>
                        <tbody id="dtCommentsTableBody">
                            <tr><td colspan="7" class="text-center p-8 text-muted">코멘트 로딩 중...</td></tr>
                        </tbody>
                    </table>
                </div>
                <div class="toss-card-body" id="dtCommentsPagination"></div>
            </div>
        `;
    }

    try {
        const res = await fetch('api.php?action=downtimes');
        const json = await res.json();
        if (!mayRender()) return;
        if (!json.success) return;

        dtDowntimesCache = json.downtimes || { host: [], service: [] };
        const hCm = (json.comments?.host || []).map(c => ({ ...c, type: 'host' }));
        const sCm = (json.comments?.service || []).map(c => ({ ...c, type: 'service' }));
        dtCommentsCache = [...hCm, ...sCm].sort((a, b) => parseInt(b.entry_time || 0) - parseInt(a.entry_time || 0));

        renderDowntimesTable();
        renderDowntimeCommentsTable();
    } catch (e) {
        if (!mayRender() || silent) return;
        if (!silent) {
            container.innerHTML = `<div class="toss-card p-6 text-center text-red-600">다운타임/메모 조회 오류: ${escapeHtml(e.message)}</div>`;
        }
    }
}

function setDtViewMode(mode) {
    initDowntimesFilters();
    clearAllSelections();
    AppState.filters.downtimes.viewMode = mode;
    document.querySelectorAll('#dtViewModeControl .segment-btn').forEach((btn, i) => {
        const modes = ['all', 'downtimes', 'comments'];
        btn.classList.toggle('active', modes[i] === mode);
    });
    const dtCard = document.getElementById('dtDowntimesCard');
    const cmCard = document.getElementById('dtCommentsCard');
    if (dtCard) dtCard.style.display = mode === 'comments' ? 'none' : 'block';
    if (cmCard) cmCard.style.display = mode === 'downtimes' ? 'none' : 'block';
}

function setDtCommentHgFilter(hgName) {
    initDowntimesFilters();
    AppState.filters.downtimes.commentHostgroup = hgName;
    AppState.filters.downtimes.commentPage = 1;
    renderDowntimeCommentsTable();
}

let dtCommentHostTimeout = null;
function debounceDtCommentHost(val) {
    initDowntimesFilters();
    AppState.filters.downtimes.commentHost = val;
    clearTimeout(dtCommentHostTimeout);
    dtCommentHostTimeout = setTimeout(() => {
        AppState.filters.downtimes.commentPage = 1;
        renderDowntimeCommentsTable();
    }, 250);
}

function setDtCommentTypeFilter(type) {
    initDowntimesFilters();
    AppState.filters.downtimes.commentType = type;
    AppState.filters.downtimes.commentPage = 1;
    document.querySelectorAll('#dtCommentTypeControl .segment-btn').forEach((btn, i) => {
        const types = ['all', 'host', 'service'];
        btn.classList.toggle('active', types[i] === type);
    });
    renderDowntimeCommentsTable();
}

let dtCommentSearchTimeout = null;
function debounceDtCommentSearch(val) {
    initDowntimesFilters();
    AppState.filters.downtimes.commentSearch = val;
    clearTimeout(dtCommentSearchTimeout);
    dtCommentSearchTimeout = setTimeout(() => {
        AppState.filters.downtimes.commentPage = 1;
        renderDowntimeCommentsTable();
    }, 250);
}

function applyDtCommentSearch() {
    const input = document.getElementById('dtCommentSearchInput');
    initDowntimesFilters();
    AppState.filters.downtimes.commentSearch = (input ? input.value : '').trim();
    AppState.filters.downtimes.commentPage = 1;
    renderDowntimeCommentsTable();
}

function resetDtCommentFilters() {
    initDowntimesFilters();
    AppState.filters.downtimes.commentHostgroup = '';
    AppState.filters.downtimes.commentHost = '';
    AppState.filters.downtimes.commentSearch = '';
    AppState.filters.downtimes.commentType = 'all';
    AppState.filters.downtimes.commentPage = 1;

    const hgEl = document.getElementById('dtCommentHgFilter');
    if (hgEl) hgEl.value = '';
    const hEl = document.getElementById('dtCommentHostFilter');
    if (hEl) hEl.value = '';
    const sEl = document.getElementById('dtCommentSearchInput');
    if (sEl) sEl.value = '';
    document.querySelectorAll('#dtCommentTypeControl .segment-btn').forEach((btn, i) => {
        btn.classList.toggle('active', i === 0);
    });
    renderDowntimeCommentsTable();
}

function renderDowntimesTable() {
    resetDowntimeSelection('downtime');
    const tbody = document.getElementById('dtDowntimesTableBody');
    const totalEl = document.getElementById('dtDowntimesTotalCount');
    if (!tbody) return;

    const hDt = dtDowntimesCache.host || [];
    const sDt = dtDowntimesCache.service || [];
    const total = hDt.length + sDt.length;

    if (totalEl) totalEl.textContent = `(총 ${total}건)`;

    if (total === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center p-8 text-muted">등록된 다운타임이 없습니다.<br><span class="text-xs">호스트 또는 서비스 목록에서 체크 후 하단 바의 "다운타임 예약"으로 등록할 수 있습니다.</span></td></tr>';
        return;
    }

    tbody.innerHTML = hDt.map(d => `
        <tr class="selectable-row" data-status-accent="downtime" onclick="toggleDowntimeRow(event, this)">
            <td>${downtimeCheckbox('host', d.downtime_id)}</td>
            <td><div class="status-cell-badges"><span class="pill pill-pending">호스트</span><span class="pill pill-downtime">다운타임</span></div></td>
            <td class="font-bold">${escapeHtml(d.host_name)}</td>
            <td><span class="font-semibold text-blue-600 font-mono text-xs truncate" style="max-width:130px;display:inline-block;" title="${escapeHtml(d.hostgroup_str || '-')}">${escapeHtml(d.hostgroup_str || '-')}</span></td>
            <td class="font-mono text-xs">${formatUnixTime(d.start_time)}</td>
            <td class="font-mono text-xs">${formatUnixTime(d.end_time)}</td>
            <td>${escapeHtml(d.author)}</td>
            <td>${escapeHtml(d.comment)}</td>
        </tr>
    `).join('') +
    sDt.map(d => `
        <tr class="selectable-row" data-status-accent="downtime" onclick="toggleDowntimeRow(event, this)">
            <td>${downtimeCheckbox('service', d.downtime_id)}</td>
            <td><div class="status-cell-badges"><span class="pill pill-pending">서비스</span><span class="pill pill-downtime">다운타임</span></div></td>
            <td class="font-bold">${escapeHtml(d.host_name)} <span class="text-sub font-normal">/ ${escapeHtml(d.service_description)}</span></td>
            <td><span class="font-semibold text-blue-600 font-mono text-xs truncate" style="max-width:130px;display:inline-block;" title="${escapeHtml(d.hostgroup_str || '-')}">${escapeHtml(d.hostgroup_str || '-')}</span></td>
            <td class="font-mono text-xs">${formatUnixTime(d.start_time)}</td>
            <td class="font-mono text-xs">${formatUnixTime(d.end_time)}</td>
            <td>${escapeHtml(d.author)}</td>
            <td>${escapeHtml(d.comment)}</td>
        </tr>
    `).join('');
}

function renderDowntimeCommentsTable() {
    resetDowntimeSelection('comment');
    const tbody = document.getElementById('dtCommentsTableBody');
    const totalEl = document.getElementById('dtCommentsTotalCount');
    if (!tbody) return;

    initDowntimesFilters();
    const f = AppState.filters.downtimes;

    // Filter by Hostgroup: check if host belongs to selected hostgroup
    let hgMembersSet = null;
    if (f.commentHostgroup) {
        const hg = (AppState.cachedData.hostgroupsConfig || []).find(g => g.hostgroup_name === f.commentHostgroup);
        if (hg && hg.members_list) {
            hgMembersSet = new Set(hg.members_list);
        }
    }

    const hostFilter = (f.commentHost || '').toLowerCase().trim();
    const searchFilter = (f.commentSearch || '').toLowerCase().trim();

    const filtered = dtCommentsCache.filter(item => {
        // 1. Type
        if (f.commentType !== 'all' && item.type !== f.commentType) return false;

        // 2. Hostgroup
        if (hgMembersSet && !hgMembersSet.has(item.host_name)) return false;

        // 3. Host
        if (hostFilter && !(item.host_name || '').toLowerCase().includes(hostFilter)) return false;

        // 4. Keyword search (content, author, service, host)
        if (searchFilter) {
            const m = (item.comment_data || '').toLowerCase();
            const a = (item.author || '').toLowerCase();
            const s = (item.service_description || '').toLowerCase();
            const h = (item.host_name || '').toLowerCase();
            if (!m.includes(searchFilter) && !a.includes(searchFilter) && !s.includes(searchFilter) && !h.includes(searchFilter)) {
                return false;
            }
        }
        return true;
    });

    if (totalEl) totalEl.textContent = `(총 ${filtered.length.toLocaleString()}건)`;

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center p-8 text-muted">일치하는 코멘트 및 메모가 없습니다.</td></tr>`;
        const pag = document.getElementById('dtCommentsPagination');
        if (pag) pag.innerHTML = '';
        return;
    }

    const limit = f.commentLimit || 20;
    const totalPages = Math.ceil(filtered.length / limit) || 1;
    const page = f.commentPage = Math.min(f.commentPage || 1, totalPages);
    const pagedItems = filtered.slice((page - 1) * limit, page * limit);

    tbody.innerHTML = pagedItems.map(c => {
        const isHost = c.type === 'host';
        const targetHtml = `<span class="font-bold">${escapeHtml(c.host_name)}</span>
            ${isHost ? '' : `<div class="text-sub text-xs">${escapeHtml(c.service_description)}</div>`}`;

        const parsed = parseNagiosComment(c.comment_data);
        const isSysAuthor = (c.author || '').includes('Nagios Process') || parsed.isFlapping;
        const authorHtml = isSysAuthor
            ? `<span class="pill pill-secondary" style="font-size:10.5px;padding:1px 6px;">시스템 자동</span>`
            : `<span class="text-xs font-semibold">${escapeHtml(c.author || '-')}</span>`;

        let contentHtml = '';
        if (parsed.isFlapping) {
            contentHtml = `<div><div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;"><span class="pill pill-warn" style="font-size:11px;font-weight:600;">상태 플래핑 알림 억제</span><span class="text-xs text-sub">${escapeHtml(parsed.brief.replace('상태 플래핑 알림 일시 억제', '').trim())}</span></div><div class="text-sub font-mono" style="font-size:11.5px;color:var(--toss-text-sub, #64748b);line-height:1.45;word-break:break-word;" title="${escapeHtml(parsed.text)}">${escapeHtml(parsed.text.trim())}</div></div>`;
        } else {
            contentHtml = `<div style="font-size:13px;line-height:1.5;color:var(--toss-text-main);word-break:break-word;white-space:pre-line;">${escapeHtml(c.comment_data ? c.comment_data.trim() : '')}</div>`;
        }

        return `
            <tr class="selectable-row" onclick="toggleDowntimeRow(event, this)">
                <td>${downtimeCheckbox(c.type, c.comment_id)}</td>
                <td style="vertical-align:top;">
                    <span class="pill ${isHost ? 'pill-pending' : 'pill-secondary'}" style="font-size:11px;">
                        ${isHost ? '호스트' : '서비스'}
                    </span>
                </td>
                <td style="vertical-align:top;">${targetHtml}</td>
                <td style="vertical-align:top;"><span class="font-semibold text-blue-600 font-mono text-xs truncate" style="max-width:130px;display:inline-block;" title="${escapeHtml(c.hostgroup_str || '-')}">${escapeHtml(c.hostgroup_str || '-')}</span></td>
                <td class="font-mono text-xs text-sub" style="vertical-align:top;white-space:nowrap;">${formatUnixTime(c.entry_time)}</td>
                <td style="vertical-align:top;">${authorHtml}</td>
                <td style="vertical-align:top;">${contentHtml}</td>
            </tr>
        `;
    }).join('');

    renderPagination('dtCommentsPagination', page, totalPages, 'goToDowntimeCommentsPage');
}

function goToDowntimeCommentsPage(p) {
    initDowntimesFilters();
    AppState.filters.downtimes.commentPage = p;
    renderDowntimeCommentsTable();
}
window.goToDowntimeCommentsPage = goToDowntimeCommentsPage;

function toggleDowntimeRow(event, row) {
    if (event.target.closest('input, button, a, label')) return;
    if (window.getSelection()?.toString()) return;
    row.querySelector('input[type="checkbox"]').click();
}

function downtimeCheckbox(type, id) {
    return `<input type="checkbox" class="custom-checkbox" aria-label="항목 #${Number(id)} 선택"
        data-type="${escapeHtml(type)}" value="${Number(id)}" onchange="highlightRow(this); updateDowntimeSelection(this.closest('table'))">`;
}

function downtimeTable(kind) {
    return document.getElementById(kind === 'downtime' ? 'dtDowntimesTableBody' : 'dtCommentsTableBody')?.closest('table');
}

function resetDowntimeSelection(kind) {
    const table = downtimeTable(kind);
    if (!table) return;
    const header = table.querySelector('thead input');
    header.checked = header.indeterminate = false;
    table.querySelectorAll('tbody input:checked').forEach(input => { input.checked = false; });
    updateFloatingActionBar();
}

function updateDowntimeSelection(table) {
    const rows = table.querySelectorAll('tbody input');
    const count = table.querySelectorAll('tbody input:checked').length;
    const header = table.querySelector('thead input');
    header.checked = count > 0 && count === rows.length;
    header.indeterminate = count > 0 && count < rows.length;
    updateFloatingActionBar();
}

function selectDowntimeRows(header) {
    const table = header.closest('table');
    table.querySelectorAll('tbody input').forEach(input => {
        input.checked = header.checked;
        highlightRow(input);
    });
    updateDowntimeSelection(table);
}

function getDowntimeSelection(kind) {
    return new Set(Array.from(downtimeTable(kind)?.querySelectorAll('tbody input:checked') || [],
        input => `${input.dataset.type}:${input.value}`));
}

function removeSelectedDowntimeRows(kind) {
    const rows = kind === 'downtime'
        ? [...dtDowntimesCache.host.map(row => ({ ...row, type: 'host' })), ...dtDowntimesCache.service.map(row => ({ ...row, type: 'service' }))]
        : dtCommentsCache;
    const ids = getDowntimeSelection(kind);
    openDowntimeRemoval(kind, rows.filter(row => ids.has(`${row.type}:${row[`${kind}_id`]}`)));
}

function hasSelectedTargetDowntime() {
    const targets = AppState.selectedTargets;
    if (!targets.size) return false;
    return (dtDowntimesCache.host || []).some(row => targets.has(`host:${row.host_name}`))
        || (dtDowntimesCache.service || []).some(row => targets.has(`service:${row.host_name}:${row.service_description}`));
}

function selectedTargetDowntimes(targets = AppState.selectedTargets) {
    return ['host', 'service'].flatMap(type => (dtDowntimesCache[type] || [])
        .filter(row => targets.has(type === 'host' ? `host:${row.host_name}` : `service:${row.host_name}:${row.service_description}`))
        .map(row => ({ ...row, type })));
}

async function loadServiceDowntimes() {
    try {
        const response = await fetch('api.php?action=downtimes');
        const result = await response.json();
        if (result.success) dtDowntimesCache = result.downtimes || { host: [], service: [] };
    } catch (e) {
        // The services list can still be used if schedule data is unavailable.
    }
    if (['services', 'hostgroups'].includes(AppState.currentTab)) updateFloatingActionBar();
}

async function cancelSelectedSchedules() {
    const tab = AppState.currentTab;
    const targets = new Map(AppState.selectedTargets);
    await loadServiceDowntimes();
    if (AppState.currentTab !== tab) return;
    const rows = selectedTargetDowntimes(targets);
    if (rows.length) openDowntimeRemoval('downtime', rows);
    else showToast('해제할 다운타임이 없습니다', '선택한 대상의 다운타임 목록을 새로고침했습니다.', 'info');
}

function openDowntimeRemoval(kind, rows) {
    if (!rows.length) return;
    const downtime = kind === 'downtime';
    const label = downtime ? '다운타임 해제' : '메모 삭제';
    const idField = `${kind}_id`;
    const name = row => `${row.host_name}${row.service_description ? ' / ' + row.service_description : ''} · #${row[idField]}${downtime ? ' · ' + formatUnixTime(row.end_time) + ' 종료' : ''}`;
    let pending = rows;
    const refresh = () => {
        if (AppState.currentTab === 'downtimes') loadDowntimesView();
        else if (['services', 'hostgroups'].includes(AppState.currentTab)) loadCurrentTabData();
    };
    openRemovalDialog(`${rows.length}건 ${label}할까요?`,
        downtime ? '해제 후 다른 다운타임이 없으면 장애 알림이 다시 발송될 수 있습니다.' : '선택한 메모를 삭제합니다.',
        rows.map(name), label, async () => {
            const failed = [];
            let completed = 0;
            for (const row of pending) {
                try {
                    await postRemoval(`delete_${kind}`, { type: row.type, [idField]: Number(row[idField]) });
                    completed++;
                } catch (e) {
                    failed.push({ row, message: `${name(row)}: ${e.message}` });
                }
            }
            pending = failed.map(item => item.row);
            if (failed.length) {
                if (completed) refresh();
                return { error: `요청 접수 ${completed}건, 실패 ${failed.length}건. 다시 누르면 실패한 항목만 재시도합니다.\n${failed.map(item => item.message).join('\n')}` };
            }
            return { message: `${completed}건의 요청을 Nagios에 전달했습니다.` };
        }, refresh);
}
/* =========================================================================
 * LOGS VIEW (Issue 11: Clean Segmented Filter)
 * ========================================================================= */

async function loadLogsView(silent = false) {
    const container = document.getElementById('view-logs');
    const f = AppState.filters.logs;
    if (silent && f.period !== '24h') return;
    const mayRender = beginViewRefresh(container, silent);

    if (!silent || !container.querySelector('.filter-bar')) container.innerHTML = `
        <div class="filter-bar event-log-range">
            <div class="segmented-control" role="group" aria-label="로그 조회 기간">
                ${[['24h', '최근 24시간'], ['7d', '최근 7일'], ['custom', '기간 지정']].map(([value, label]) =>
                    `<button type="button" class="segment-btn ${f.period === value ? 'active' : ''}" aria-pressed="${f.period === value}" onclick="setLogsPeriod('${value}')">${label}</button>`).join('')}
            </div>
            ${f.period === 'custom' ? `<form class="alarm-range" onsubmit="event.preventDefault(); applyLogsRange(this)">
                <label>시작일 <input type="date" name="from" class="modal-input" required value="${escapeHtml(f.from)}" min="${alarmDate(90)}" max="${alarmDate()}"></label>
                <label>종료일 <input type="date" name="to" class="modal-input" required value="${escapeHtml(f.to)}" min="${alarmDate(90)}" max="${alarmDate()}"></label>
                <button class="btn btn-primary btn-sm">조회</button>
            </form>` : ''}
        </div>
        <div class="filter-bar">
            <div class="segmented-control">
                <button class="segment-btn ${f.type === 'all' ? 'active' : ''}" onclick="setLogsTypeFilter('all')">전체 로그</button>
                <button class="segment-btn ${f.type === 'SERVICE_ALERT' ? 'active' : ''}" onclick="setLogsTypeFilter('SERVICE_ALERT')">서비스 알림</button>
                <button class="segment-btn ${f.type === 'HOST_ALERT' ? 'active' : ''}" onclick="setLogsTypeFilter('HOST_ALERT')">호스트 알림</button>
                <button class="segment-btn ${f.type === 'NOTIFICATION' ? 'active' : ''}" onclick="setLogsTypeFilter('NOTIFICATION')">발송 내역</button>
                <button class="segment-btn ${f.type === 'DOWNTIME_ALERT' ? 'active' : ''}" onclick="setLogsTypeFilter('DOWNTIME_ALERT')">다운타임</button>
                <button class="segment-btn ${f.type === 'FLAPPING' ? 'active' : ''}" onclick="setLogsTypeFilter('FLAPPING')">플래핑(Flapping)</button>
            </div>

            <div style="display:flex;gap:8px;align-items:center;">
                <div class="search-input-wrap">
                    <span class="search-icon">
                        <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </span>
                    <input type="text" id="logsSearchInput" class="search-input" placeholder="로그 검색..."
                        value="${escapeHtml(f.search)}"
                        onkeydown="if(event.key==='Enter') applyLogsSearch()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyLogsSearch()">검색</button>
            </div>
        </div>

        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>이벤트 로그</span>
                </div>
                <button class="btn btn-secondary btn-sm" onclick="loadLogsView()">새로고침</button>
            </div>
            <div id="logsReadWarnings" class="text-sub text-xs" role="status" hidden></div>
            <div class="toss-table-wrap">
                <table class="toss-table">
                    <thead>
                        <tr>
                            <th style="width: 170px;">일시 (KST)</th>
                            <th style="width: 110px;">구분</th>
                            <th>호스트</th>
                            <th>서비스</th>
                            <th>상태</th>
                            <th>메시지 내용</th>
                        </tr>
                    </thead>
                    <tbody id="logsTableBody">
                        <tr><td colspan="6" class="text-center p-8 text-muted">로그 데이터 로딩 중...</td></tr>
                    </tbody>
                </table>
            </div>
            <div class="toss-card-body" id="logsPagination"></div>
        </div>
    `;

    try {
        const query = new URLSearchParams({
            action: 'logs',
            period: f.period,
            from: f.from,
            to: f.to,
            page: f.page,
            limit: f.limit,
            type: f.type,
            search: f.search
        });
        const res = await fetch(`api.php?${query.toString()}`);
        const json = await res.json();
        if (!mayRender()) return;
        if (!json.success) throw new Error(json.message || '로그 조회에 실패했습니다.');

        renderLogsTable(json);
    } catch (e) {
        if (!mayRender() || silent) return;
        document.getElementById('logsTableBody').innerHTML = `<tr><td colspan="6" class="text-center p-6 text-red-600">로그 조회 오류: ${escapeHtml(e.message)}</td></tr>`;
    }
}

function setLogsPeriod(period) {
    const f = AppState.filters.logs;
    f.period = period;
    f.page = 1;
    if (period === 'custom') {
        f.from ||= alarmDate(6);
        f.to ||= alarmDate();
    }
    loadLogsView();
}

function applyLogsRange(form) {
    Object.assign(AppState.filters.logs, {
        from: form.elements.from.value, to: form.elements.to.value, page: 1
    });
    loadLogsView();
}

function setLogsTypeFilter(t) {
    AppState.filters.logs.type = t;
    AppState.filters.logs.page = 1;
    loadLogsView();
}

let logSearchTimeout = null;
function debounceLogsSearch(val) {
    AppState.filters.logs._draft = val;
}

function applyLogsSearch() {
    const input = document.getElementById('logsSearchInput');
    AppState.filters.logs.search = (input ? input.value : AppState.filters.logs._draft || '').trim();
    AppState.filters.logs.page = 1;
    loadLogsView();
}

function renderLogsTable(json) {
    const tbody = document.getElementById('logsTableBody');
    const warnings = document.getElementById('logsReadWarnings');
    warnings.textContent = (json.warnings || []).join(' ');
    warnings.hidden = !warnings.textContent;
    if (!json.items || json.items.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center p-8 text-muted">일치하는 로그가 없습니다.</td></tr>`;
        document.getElementById("logsPagination").replaceChildren();
        return;
    }

    tbody.innerHTML = json.items.map(l => {
        const isFlapping = (l.type === 'FLAPPING' || l.is_flapping || (l.message && l.message.toLowerCase().includes('flapping')));
        let pill = 'pill-pending';
        if (isFlapping) pill = 'pill-warn';
        else if (statusAccent(l.state) === 'critical') pill = 'pill-crit';
        else if (l.state === 'WARNING') pill = 'pill-warn';
        else if (l.state === 'UNKNOWN') pill = 'pill-unknown';
        else if (l.state === 'OK' || l.state === 'UP') pill = 'pill-ok';

        const typeHtml = isFlapping
            ? `<span class="pill pill-warn" style="font-size: 11px; font-weight: 700;">FLAPPING</span>`
            : `<span class="pill pill-pending text-xs">${l.type}</span>`;

        return `
            <tr data-status-accent="${statusAccent(l.state) || (isFlapping ? 'warning' : '')}">
                <td class="font-mono text-xs text-sub">${formatUnixTime(l.timestamp)}</td>
                <td>${typeHtml}</td>
                <td class="font-bold">${escapeHtml(l.host || '-')}</td>
                <td class="text-blue-600">${escapeHtml(l.service || '-')}</td>
                <td>${l.state ? `<span class="pill ${pill}">${escapeHtml(l.state)}</span>` : '-'}</td>
                <td class="text-xs font-mono" style="word-break: break-all; max-width: 520px; line-height: 1.5;" title="${escapeHtml(l.message)}">
                    ${escapeHtml(l.message)}
                </td>
            </tr>
        `;
    }).join('');

    renderPagination('logsPagination', json.page, json.total_pages, (p) => {
        AppState.filters.logs.page = p;
        loadLogsView();
    });
}
/* =========================================================================
 * AVAILABILITY REPORT (Requirement 5)
 * ========================================================================= */

let availPage = 1;
let availRequestId = 0;
let availHostgroupsRequest = null;
let renderedAvailHosts = null;
let availGroupHostRequestId = 0;

async function loadAvailabilityView(silent = false) {
    const container = document.getElementById('view-availability');
    const mayRender = beginViewRefresh(container, silent);
    const f = AppState.filters.availability;
    ensureAvailHostList();

    if (!container.querySelector('.filter-bar')) {

        container.innerHTML = `
            <div class="filter-bar" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
                <div class="filter-group" style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                    <div class="segmented-control" id="availRangeControl">
                        <button class="segment-btn ${f.range === '24h' ? 'active' : ''}" onclick="setAvailRange('24h')">최근 24시간</button>
                        <button class="segment-btn ${f.range === '7d' ? 'active' : ''}" onclick="setAvailRange('7d')">최근 7일</button>
                        <button class="segment-btn ${f.range === '30d' ? 'active' : ''}" onclick="setAvailRange('30d')">최근 30일</button>
                        <button class="segment-btn ${f.range === 'custom' ? 'active' : ''}" onclick="setAvailRange('custom')">직접 지정</button>
                    </div>
                    <div id="availCustomDateWrap" style="display:${f.range === 'custom' ? 'inline-flex' : 'none'}; align-items:center; gap:6px;">
                        <input type="date" id="availStartDate" class="modal-input" style="padding:4px 8px;font-size:12px;height:32px;width:130px;" value="${escapeHtml(f.start_date || '')}">
                        <span style="font-size:12px;color:var(--toss-text-sub);">~</span>
                        <input type="date" id="availEndDate" class="modal-input" style="padding:4px 8px;font-size:12px;height:32px;width:130px;" value="${escapeHtml(f.end_date || '')}">
                        <button class="btn btn-primary btn-sm" onclick="applyCustomAvailDate()">조회</button>
                    </div>

                    <!-- 상태 필터 -->
                    <div class="segmented-control" id="availStateControl">
                        <button class="segment-btn ${(!f.state || f.state === 'all') ? 'active' : ''}" onclick="setAvailState('all')">전체 상태</button>
                        <button class="segment-btn ${f.state === 'normal' ? 'active' : ''}" onclick="setAvailState('normal')">정상 (UP/OK)</button>
                        <button class="segment-btn ${f.state === 'problem' ? 'active' : ''}" onclick="setAvailState('problem')">장애 대상만</button>
                    </div>
                </div>

                <div style="display:flex; gap:8px; align-items:center; margin-left:auto;">
                    <div class="search-input-wrap" style="min-width:180px;">
                        <span class="search-icon">
                            <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                        </span>
                        <input type="text" id="availSearchInput" class="search-input" placeholder="호스트 또는 서비스 검색..."
                            value="${escapeHtml(f.target)}"
                            onkeydown="if(event.key==='Enter') applyAvailSearch()">
                    </div>
                    <button class="btn btn-primary btn-sm" onclick="applyAvailSearch()">검색</button>
                    <button class="btn btn-secondary btn-sm" onclick="resetAllAvailFilters()" title="필터 초기화">초기화</button>
                </div>
            </div>

            <div class="avail-target-bar" role="group" aria-label="보고서 대상">
                <div class="avail-target-item avail-target-type">
                    <span id="availTypeLabel">보고서 유형</span>
                    <div class="segmented-control" id="availTypeControl" role="group" aria-labelledby="availTypeLabel">
                        <button class="segment-btn ${f.type === 'host' ? 'active' : ''}" onclick="setAvailType('host')">호스트</button>
                        <button class="segment-btn ${f.type === 'service' ? 'active' : ''}" onclick="setAvailType('service')">서비스</button>
                    </div>
                </div>
                <div class="avail-target-item">
                    <label for="availHgSelect">대상 호스트그룹</label>
                    <select id="availHgSelect" class="modal-input" onchange="setAvailHostgroup(this.value)">
                        <option value="">전체 호스트그룹</option>
                    </select>
                </div>
                <div class="avail-target-item">
                    <label for="availHostSelect">대상 호스트</label>
                    <select id="availHostSelect" class="modal-input" onchange="onAvailHostChange(this.value)">
                        <option value="">전체 호스트</option>
                    </select>
                </div>
                <div class="avail-target-item" id="availServiceTarget" ${f.type === 'service' ? '' : 'hidden'}>
                    <label for="availServiceSelect">대상 서비스</label>
                    <select id="availServiceSelect" class="modal-input" onchange="onAvailServiceChange(this.value)" ${f.host ? '' : 'disabled'}>
                        <option value="">${f.host ? '전체 서비스' : '호스트를 먼저 선택'}</option>
                        ${(AppState.cachedData.currentHostServices || []).map(s => `<option value="${escapeHtml(s)}" ${f.service === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                    </select>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" id="availResetTarget" onclick="resetAvailTarget()" ${f.host || f.service ? '' : 'hidden'}>
                    대상 해제
                </button>
            </div>

            <div id="availSummaryContent"></div>

            <div class="toss-card">
                <div class="toss-card-header">
                    <div class="toss-card-title">
                        <span>가용성(Availability / SLA) 상세 보고서</span>
                    </div>
                    <div id="availTotalCount" class="text-sub font-semibold" style="font-size: 13px;"></div>
                </div>
                <div class="toss-table-wrap">
                    <table class="toss-table">
                        <thead>
                            <tr>
                                <th>대상</th>
                                <th>현재 상태</th>
                                <th style="width: 220px;">가용성 (SLA %)</th>
                                <th>정상 (Up/OK)</th>
                                <th>장애 (Down/Crit)</th>
                                <th>상태 정보</th>
                            </tr>
                        </thead>
                        <tbody id="availTableBody">
                            <tr><td colspan="6" class="text-center p-8 text-muted">가용성 데이터 분석 중...</td></tr>
                        </tbody>
                    </table>
                </div>
                <div class="toss-card-body" id="availPagination"></div>
            </div>
        `;
    } else {
        document.querySelectorAll('#availRangeControl .segment-btn').forEach((btn, i) => {
            const ranges = ['24h', '7d', '30d', 'custom'];
            btn.classList.toggle('active', ranges[i] === f.range);
        });
        document.querySelectorAll('#availTypeControl .segment-btn').forEach((btn, i) => {
            const types = ['host', 'service'];
            btn.classList.toggle('active', types[i] === f.type);
        });
    }

    syncAvailTargetControls();
    ensureAvailHostgroups();
    syncAvailHostOptions();
    const requestId = ++availRequestId;

    try {
        const query = new URLSearchParams({
            action: 'availability',
            range: f.range,
            type: f.type,
            target: f.target,
            hostgroup: f.hostgroup || '',
            state: f.state || 'all',
            start_date: f.start_date || '',
            end_date: f.end_date || '',
            host: f.host || '',
            service: f.service || '',
            page: availPage,
            limit: 50
        });
        const res = await fetch(`api.php?${query.toString()}`);
        const json = await res.json();
        if (!mayRender()) return;
        if (requestId !== availRequestId || !json.success) return;

        renderAvailabilityData(json);
    } catch (e) {
        if (!mayRender() || silent) return;
        if (requestId !== availRequestId) return;
        document.getElementById('availTableBody').innerHTML = `<tr><td colspan="6" class="text-center p-6 text-red-600">가용성 조회 오류: ${e.message}</td></tr>`;
    }
}


function ensureAvailHostgroups() {
    const select = document.getElementById('availHgSelect');
    if (!select) return;

    const fill = groups => {
        const selected = AppState.filters.availability.hostgroup;
        select.innerHTML = '<option value="">전체 호스트그룹</option>' + groups.map(group =>
            `<option value="${escapeHtml(group.hostgroup_name)}">${escapeHtml(group.alias || group.hostgroup_name)}</option>`
        ).join('');
        select.value = selected;
        select.disabled = false;
    };
    const cached = AppState.cachedData.hostgroupsConfig || [];
    if (cached.length) {
        if (select.options.length === 1) fill(cached);
        else select.value = AppState.filters.availability.hostgroup;
        return;
    }
    if (availHostgroupsRequest) return;
    select.disabled = true;
    select.options[0].text = '호스트그룹 불러오는 중…';
    availHostgroupsRequest = fetch('api.php?action=get_hostgroups_config')
        .then(response => response.json())
        .then(result => {
            if (!result.success || !Array.isArray(result.hostgroups)) throw new Error('호스트그룹 목록 응답 오류');
            AppState.cachedData.hostgroupsConfig = result.hostgroups;
            fill(result.hostgroups);
        })
        .catch(() => { select.options[0].text = '호스트그룹을 불러오지 못했습니다'; })
        .finally(() => { availHostgroupsRequest = null; });
}

async function ensureAvailHostList() {
    if (!AppState.cachedData.allHostNames || AppState.cachedData.allHostNames.length === 0) {
        try {
            const res = await fetch('api.php?action=hosts&limit=1000');
            const json = await res.json();
            if (json.success && json.hosts) {
                AppState.cachedData.allHostNames = json.hosts.map(h => h.host_name).sort();
                if (!AppState.filters.availability.hostgroup) syncAvailHostOptions();
            }
        } catch (e) {}
    }
}

function fillAvailHosts(select, label, names) {
    select.innerHTML = `<option value="">${escapeHtml(label)}</option>` + names.map(name =>
        `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`
    ).join('');
    select.value = AppState.filters.availability.host;
}

async function syncAvailHostOptions() {
    const select = document.getElementById('availHostSelect');
    if (!select) return;
    const group = AppState.filters.availability.hostgroup;
    if (!group) {
        const hosts = AppState.cachedData.allHostNames || [];
        if (select.dataset.group === '' && renderedAvailHosts === hosts) return;
        availGroupHostRequestId++;
        select.dataset.group = '';
        renderedAvailHosts = hosts;
        fillAvailHosts(select, '전체 호스트', hosts);
        select.disabled = false;
        return;
    }
    if (select.dataset.group === group) return;

    const requestId = ++availGroupHostRequestId;
    select.dataset.group = group;
    select.disabled = true;
    fillAvailHosts(select, '소속 호스트 불러오는 중…', []);
    try {
        const query = new URLSearchParams({ action: 'hostgroups', detail: group });
        const response = await fetch(`api.php?${query}`);
        const data = await response.json();
        if (requestId !== availGroupHostRequestId || AppState.filters.availability.hostgroup !== group) return;
        const members = data.hostgroups?.find(item => item.hostgroup_name === group)?.hosts;
        if (!data.success || !Array.isArray(members)) throw new Error('Group lookup failed');
        const hosts = [...new Set(members.map(host => host.host_name).filter(Boolean))].sort();
        fillAvailHosts(select, hosts.length ? '그룹 내 전체 호스트' : '소속 호스트 없음', hosts);
        select.disabled = hosts.length === 0;
    } catch {
        if (requestId !== availGroupHostRequestId || AppState.filters.availability.hostgroup !== group) return;
        fillAvailHosts(select, '소속 호스트를 불러오지 못했습니다', []);
    }
}

function syncAvailTargetControls() {
    const f = AppState.filters.availability;
    const host = document.getElementById('availHostSelect');
    const service = document.getElementById('availServiceSelect');
    const reset = document.getElementById('availResetTarget');
    const serviceField = document.getElementById('availServiceTarget');
    if (serviceField) serviceField.hidden = f.type !== 'service';
    if (host && (f.host === '' || Array.from(host.options).some(option => option.value === f.host))) host.value = f.host;
    if (reset) reset.hidden = !f.host && !f.service;
    if (service && !f.host) {
        if (!service.disabled || service.options[0]?.text !== '호스트를 먼저 선택') {
            service.innerHTML = '<option value="">호스트를 먼저 선택</option>';
        }
        service.disabled = true;
    }
}

async function onAvailHostChange(hostName, serviceName = '') {
    const f = AppState.filters.availability;
    f.host = hostName;
    f.service = serviceName;
    availPage = 1;
    syncAvailTargetControls();

    if (f.type !== 'service') {
        loadAvailabilityView();
        return;
    }

    const svcSel = document.getElementById('availServiceSelect');
    if (!hostName) {
        AppState.cachedData.currentHostServices = [];
        if (svcSel) {
            svcSel.innerHTML = '<option value="">전체 서비스</option>';
            svcSel.disabled = true;
        }
        loadAvailabilityView();
        return;
    }

    if (svcSel) {
        svcSel.disabled = true;
        svcSel.innerHTML = '<option value="">서비스 로딩 중...</option>';
    }

    try {
        const res = await fetch(`api.php?action=services&host=${encodeURIComponent(hostName)}&limit=200`);
        const json = await res.json();
        if (f.type !== 'service' || f.host !== hostName) return;
        if (json.success && json.services) {
            AppState.cachedData.currentHostServices = Array.from(new Set(json.services.filter(s => s.host_name === hostName).map(s => s.service_description))).sort();
            if (svcSel) {
                svcSel.disabled = false;
                svcSel.innerHTML = '<option value="">전체 서비스</option>' +
                    AppState.cachedData.currentHostServices.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
                svcSel.value = f.service;
            }
        }
    } catch (e) {
        if (f.type !== 'service' || f.host !== hostName) return;
        if (svcSel) svcSel.innerHTML = '<option value="">서비스 로딩 실패</option>';
    }

    loadAvailabilityView();
}

function onAvailServiceChange(serviceName) {
    const f = AppState.filters.availability;
    f.service = serviceName;
    if (serviceName) {
        f.type = 'service';
    }
    availPage = 1;
    loadAvailabilityView();
}

function resetAvailTarget() {
    const f = AppState.filters.availability;
    f.host = '';
    f.service = '';
    AppState.cachedData.currentHostServices = [];
    availPage = 1;
    loadAvailabilityView();
}

function filterAvailByRow(host, service) {
    const f = AppState.filters.availability;
    f.type = service ? 'service' : 'host';
    onAvailHostChange(host, service || '');
}

function setAvailHostgroup(hg) {
    AppState.filters.availability.hostgroup = hg;
    resetAvailTarget();
}

function setAvailState(st) {
    AppState.filters.availability.state = st;
    document.querySelectorAll('#availStateControl .segment-btn').forEach(btn => {
        const onclickAttr = btn.getAttribute('onclick') || '';
        btn.classList.toggle('active', onclickAttr.includes(`'${st}'`));
    });
    availPage = 1;
    loadAvailabilityView();
}

function resetAllAvailFilters() {
    const f = AppState.filters.availability;
    f.hostgroup = '';
    f.state = 'all';
    f.type = 'host';
    f.target = '';
    f.host = '';
    f.service = '';
    f.range = '7d';
    f.start_date = '';
    f.end_date = '';
    availPage = 1;
    const searchInput = document.getElementById('availSearchInput');
    if (searchInput) searchInput.value = '';
    const hgSelect = document.getElementById('availHgSelect');
    if (hgSelect) hgSelect.value = '';
    loadAvailabilityView();
}

function clearAvailFilter() {
    const f = AppState.filters.availability;
    f.host = '';
    f.service = '';
    availPage = 1;
    loadAvailabilityView();
}

function setAvailRange(r) {
    AppState.filters.availability.range = r;
    document.querySelectorAll('#availRangeControl .segment-btn').forEach(btn => {
        const onclickAttr = btn.getAttribute('onclick') || '';
        btn.classList.toggle('active', onclickAttr.includes(`'${r}'`));
    });
    const customWrap = document.getElementById('availCustomDateWrap');
    if (customWrap) {
        customWrap.style.display = r === 'custom' ? 'inline-flex' : 'none';
    }
    if (r !== 'custom') {
        availPage = 1;
        loadAvailabilityView();
    }
}

function applyCustomAvailDate() {
    const s = document.getElementById('availStartDate')?.value;
    const e = document.getElementById('availEndDate')?.value;
    if (!s || !e) {
        alert('시작일과 종료일을 모두 선택해주세요.');
        return;
    }
    AppState.filters.availability.range = 'custom';
    AppState.filters.availability.start_date = s;
    AppState.filters.availability.end_date = e;
    availPage = 1;
    loadAvailabilityView();
}

function setAvailType(t) {
    const f = AppState.filters.availability;
    if (f.type === t) return;
    f.type = t;
    if (t === 'service' && f.host) {
        onAvailHostChange(f.host);
        return;
    }
    f.service = '';
    availPage = 1;
    loadAvailabilityView();
}

function applyAvailSearch() {
    const input = document.getElementById('availSearchInput');
    AppState.filters.availability.target = (input ? input.value : '').trim();
    availPage = 1;
    loadAvailabilityView();
}

function renderAvailabilityData(json) {
    const summaryContainer = document.getElementById('availSummaryContent');
    const tbody = document.getElementById('availTableBody');
    const totalEl = document.getElementById('availTotalCount');

    if (totalEl) {
        const f2 = AppState.filters.availability;
        const filterBadge = f2.host ? `<button class="btn btn-secondary btn-sm" onclick="clearAvailFilter()" style="margin-left:10px;font-size:11px;">&times; ${escapeHtml(f2.host)}${f2.service ? ' / '+escapeHtml(f2.service) : ''} 초기화</button>` : '';
        totalEl.innerHTML = `총 ${json.total_items.toLocaleString()}개 항목 (${json.start_datetime} ~ ${json.end_datetime})${filterBadge}`;
    }

    if (summaryContainer) {
        const subject = [json.selected_hostgroup, json.selected_host, json.selected_service].filter(Boolean).join(' / ')
            || (json.type === 'service' ? '전체 서비스' : '전체 호스트');
        const pct = json.overall_avail_pct;
        const barColor = pct >= 99.9 ? '#10b981' : pct >= 99.0 ? '#3182f6' : pct >= 95.0 ? '#f59e0b' : '#ef4444';
        summaryContainer.innerHTML = `
            <div class="stats-grid" style="grid-template-columns: 1fr 2fr; margin-bottom: 16px;">
                <div class="stat-card" style="display: flex; flex-direction: column; justify-content: center;">
                    <div class="stat-header">
                        <span>전체 평균 가용성 (SLA)</span>
                        <span class="pill pill-ok">${json.range.toUpperCase()}</span>
                    </div>
                    <div class="stat-value" style="font-size: 32px; color: ${barColor}; margin-top: 8px;">
                        ${pct}%
                    </div>
                    <div style="margin-top: 10px; background: var(--toss-border, #e2e8f0); border-radius: 999px; height: 8px; overflow: hidden;">
                        <div style="background: ${barColor}; width: ${pct}%; height: 100%;"></div>
                    </div>
                </div>

                <div class="stat-card" style="display: flex; flex-direction: column; justify-content: center;">
                    <div class="stat-header">
                        <span>분석 요약</span>
                        <span class="text-sub font-mono" style="font-size: 11.5px;">Nagios Core SLA Report</span>
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; font-size: 13px;">
                        <div>
                            <span class="text-sub">분석 대상:</span>
                            <strong style="margin-left: 6px;">${escapeHtml(subject)} (${json.total_items.toLocaleString()}개)</strong>
                        </div>
                        <div>
                            <span class="text-sub">분석 범위:</span>
                            <strong style="margin-left: 6px;">${json.range === '24h' ? '최근 24시간' : json.range === '7d' ? '최근 7일' : '최근 30일'}</strong>
                        </div>
                        <div>
                            <span class="text-sub">시작 일시:</span>
                            <span class="font-mono text-sub" style="margin-left: 6px;">${json.start_datetime}</span>
                        </div>
                        <div>
                            <span class="text-sub">종료 일시:</span>
                            <span class="font-mono text-sub" style="margin-left: 6px;">${json.end_datetime}</span>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    if (!json.items || json.items.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center p-8 text-muted">일치하는 가용성 항목이 없습니다.</td></tr>`;
        return;
    }

    tbody.innerHTML = json.items.map(item => {
        const isHost = item.type === 'host';
        const name = isHost ? item.name : `${item.host_name} / ${item.service_description}`;
        const state = item.current_state;
        const accent = statusAccent(state);
        const pillClass = { critical: 'pill-crit', warning: 'pill-warn', unknown: 'pill-unknown' }[accent]
            || (state === 'UP' || state === 'OK' ? 'pill-ok' : 'pill-pending');
        const avail = item.avail_pct;
        const barColor = avail >= 99.9 ? '#10b981' : avail >= 99.0 ? '#3182f6' : avail >= 95.0 ? '#f59e0b' : '#ef4444';
        const rowH = escapeHtml(isHost ? item.name : item.host_name);
        const rowS = isHost ? '' : escapeHtml(item.service_description || '');

        return `
            <tr data-status-accent="${accent}" style="cursor:pointer;" onclick="filterAvailByRow('${rowH}', '${rowS}')" title="클릭: 이 항목만 조회">
                <td>
                    <div class="font-bold">${escapeHtml(isHost ? item.name : item.host_name)}</div>
                    ${!isHost ? `<div class="text-blue-600 font-semibold" style="font-size: 12px;">${escapeHtml(item.service_description)}</div>` : `<div class="text-sub font-mono" style="font-size: 11px;">${escapeHtml(item.alias || item.address || '')}</div>`}
                </td>
                <td><span class="pill ${pillClass}">${state}</span></td>
                <td>
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
                        <span class="font-mono font-bold" style="color: ${barColor};">${avail}%</span>
                    </div>
                    <div style="background: var(--toss-border, #e2e8f0); border-radius: 999px; height: 6px; overflow: hidden; width: 100%;">
                        <div style="background: ${barColor}; width: ${avail}%; height: 100%;"></div>
                    </div>
                </td>
                <td class="font-mono text-xs">${isHost ? item.up_pct : item.ok_pct}%</td>
                <td class="font-mono text-xs" style="color: ${item.down_pct > 0 || item.crit_pct > 0 ? 'var(--status-crit)' : 'inherit'};">
                    ${isHost ? item.down_pct : item.crit_pct}%
                </td>
                <td class="text-xs truncate font-mono" style="max-width: 320px;" title="${escapeHtml(item.plugin_output || '-')}">
                    ${escapeHtml(item.plugin_output || '-')}
                </td>
            </tr>
        `;
    }).join('');

    renderPagination('availPagination', json.page, json.total_pages, (p) => {
        availPage = p;
        loadAvailabilityView();
    });
}
/* =========================================================================
 * CONFIGURATION MANAGEMENT (Issue 1, 2, 3, 6, 7 + Global & Audit)
 * ========================================================================= */

let configTab = 'hostgroups';

function openConfigModal(html) {
    const modal = document.getElementById('configModal') || document.getElementById('confirmModal');
    modal.innerHTML = html;
    modal.style.setProperty('display', 'flex', 'important');
    modal.classList.add('show');
    return modal;
}


/* =========================================================================
 * TIMEPERIODS CONFIG VIEW & EDITOR
 * ========================================================================= */

let timeperiodsCache = [];

async function loadTimeperiodsConfigView() {
    const content = document.getElementById('configSubTabContent');
    content.innerHTML = '<div class="toss-card p-6 text-center text-muted">Timeperiod 설정 로딩 중...</div>';

    try {
        const res = await fetch('api.php?action=get_timeperiods');
        const json = await res.json();
        if (!json.success) {
            content.innerHTML = `<div class="toss-card p-6 text-center text-red-600">오류: ${json.error || '로딩 실패'}</div>`;
            return;
        }

        timeperiodsCache = json.timeperiods || [];
        renderTimeperiodsTable(timeperiodsCache);
    } catch (e) {
        content.innerHTML = `<div class="toss-card p-6 text-center text-red-600">오류 발생: ${e.message}</div>`;
    }
}

function renderTimeperiodsTable(list) {
    const content = document.getElementById('configSubTabContent');

    content.innerHTML = `
        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>점검 및 알림 시간대(Timeperiods) 관리 (총 ${list.length}개)</span>
                </div>
                <button class="btn btn-primary btn-sm" onclick="openTimeperiodModal()">
                    + 새 Timeperiod 추가
                </button>
            </div>
            <div class="toss-table-wrap">
                <table class="toss-table">
                    <thead>
                        <tr>
                            <th style="width: 200px;">이름 (timeperiod_name)</th>
                            <th style="width: 240px;">설명 / 별칭 (alias)</th>
                            <th>요일별 정의 시간</th>
                            <th style="width: 130px;">관리</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${list.length === 0 ? '<tr><td colspan="4" class="text-center p-8 text-muted">등록된 Timeperiod가 없습니다.</td></tr>' :
                            list.map(tp => {
                                const days = tp.days || {};
                                const dayEntries = Object.entries(days);
                                const allDays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
                                const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];

                                const isAll24 = dayEntries.length === 7 && dayEntries.every(([_, v]) => v === '00:00-24:00');
                                const isAllSameTime = dayEntries.length === 7 && days['monday'] && allDays.every(d => days[d] === days['monday']);
                                const isWeekdaysSame = weekdays.every(d => days[d] && days[d] === days['monday']) && !days['saturday'] && !days['sunday'];
                                const isWeekdaysSatSame = weekdays.every(d => days[d] && days[d] === days['monday']) && days['saturday'] === days['monday'] && !days['sunday'];

                                let daySummary = '';
                                if (isAll24) {
                                    daySummary = '<span class="pill pill-ok" style="font-size:11.5px;">24시간 365일 (24x7)</span>';
                                } else if (isAllSameTime) {
                                    daySummary = `<span class="pill pill-pending" style="font-size:11.5px;">매일(월~일) ${escapeHtml(days['monday'])}</span>`;
                                } else if (isWeekdaysSame && days['monday']) {
                                    daySummary = `<span class="pill pill-pending" style="font-size:11.5px;">평일(월~금) ${escapeHtml(days['monday'])}</span>`;
                                } else if (isWeekdaysSatSame && days['monday']) {
                                    daySummary = `<span class="pill pill-pending" style="font-size:11.5px;">월~토 ${escapeHtml(days['monday'])}</span>`;
                                } else if (dayEntries.length > 0) {
                                    const dayShortMap = { sunday:'일', monday:'월', tuesday:'화', wednesday:'수', thursday:'목', friday:'금', saturday:'토' };
                                    daySummary = `<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">` +
                                        dayEntries.map(([d, t]) => {
                                            const label = dayShortMap[d.toLowerCase()] || d.slice(0, 3);
                                            return `<span class="pill pill-secondary" style="font-size:11px;padding:2px 7px;">${label}: ${escapeHtml(t)}</span>`;
                                        }).join('') +
                                        `</div>`;
                                } else {
                                    daySummary = '<span class="pill pill-secondary" style="font-size:11px;color:var(--toss-text-muted, #94a3b8);">설정된 요일 없음</span>';
                                }

                                const isBuiltin = ['24x7', 'workhours', 'none'].includes(tp.timeperiod_name);

                                return `
                                    <tr>
                                        <td class="font-bold text-blue-600">${escapeHtml(tp.timeperiod_name)}</td>
                                        <td>${escapeHtml(tp.alias || '-')}</td>
                                        <td>${daySummary || '<span class="text-muted text-xs">설정된 요일 없음</span>'}</td>
                                        <td>
                                            <div style="display: flex; gap: 4px;">
                                                <button class="btn btn-secondary btn-sm" onclick="editTimeperiod('${escapeHtml(tp.timeperiod_name)}')">설정 편집</button>
                                                ${isBuiltin ? '' : `<button class="btn btn-danger btn-sm" onclick="deleteTimeperiod('${escapeHtml(tp.timeperiod_name)}')">삭제</button>`}
                                            </div>
                                        </td>
                                    </tr>
                                `;
                            }).join('')
                        }
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function openTimeperiodModal(editTp = null) {
    const isEdit = !!editTp;
    const title = isEdit ? 'Timeperiod 수정' : '새 Timeperiod 추가';
    const name = editTp ? editTp.timeperiod_name : '';
    const alias = editTp ? (editTp.alias || '') : '';
    const days = editTp ? (editTp.days || {}) : {
        monday: '09:00-18:00',
        tuesday: '09:00-18:00',
        wednesday: '09:00-18:00',
        thursday: '09:00-18:00',
        friday: '09:00-18:00',
        saturday: '',
        sunday: ''
    };

    const dayLabels = {
        monday: '월요일 (Monday)',
        tuesday: '화요일 (Tuesday)',
        wednesday: '수요일 (Wednesday)',
        thursday: '목요일 (Thursday)',
        friday: '금요일 (Friday)',
        saturday: '토요일 (Saturday)',
        sunday: '일요일 (Sunday)'
    };

    const html = `
        <div class="modal-card" style="max-width: 600px;">
            <div class="modal-title">${title}</div>
            <div class="modal-desc">호스트 및 서비스의 점검 주기 또는 알람 발송 시간대로 사용되는 Timeperiod 정의입니다.</div>

            <form id="timeperiodForm" onsubmit="submitTimeperiodForm(event, ${isEdit})">
                <div class="modal-form-group">
                    <label class="modal-form-label">Timeperiod 이름 *</label>
                    <input type="text" id="tpNameInput" class="modal-input" required value="${escapeHtml(name)}" ${isEdit ? 'readonly style="background:var(--toss-bg, #f1f5f9);"' : ''} placeholder="예: workhours_custom">
                </div>
                <div class="modal-form-group">
                    <label class="modal-form-label">설명 / 별칭 (alias)</label>
                    <input type="text" id="tpAliasInput" class="modal-input" value="${escapeHtml(alias)}" placeholder="예: 평일 업무시간 점검대">
                </div>

                <div class="modal-form-group">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <label class="modal-form-label" style="margin:0;">요일별 시간대 설정 (HH:MM-HH:MM)</label>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="apply24x7Preset()">24시간 전체 적용</button>
                    </div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                        ${Object.entries(dayLabels).map(([key, label]) => `
                            <div>
                                <label style="font-size:11.5px;color:var(--toss-text-sub);display:block;margin-bottom:2px;">${label}</label>
                                <input type="text" id="tpDay_${key}" class="modal-input font-mono" style="padding:4px 8px;font-size:12px;" value="${escapeHtml(days[key] || '')}" placeholder="예: 09:00-18:00 (비워두면 제외)">
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div class="modal-actions">
                    <button type="button" class="btn btn-secondary" onclick="closeModal()">취소</button>
                    <button type="submit" id="tpSubmitBtn" class="btn btn-primary">저장 및 반영</button>
                </div>
            </form>
        </div>
    `;

    openConfigModal(html);
}

function apply24x7Preset() {
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    days.forEach(d => {
        const inp = document.getElementById(`tpDay_${d}`);
        if (inp) inp.value = '00:00-24:00';
    });
}

function editTimeperiod(name) {
    const tp = timeperiodsCache.find(t => t.timeperiod_name === name);
    if (tp) openTimeperiodModal(tp);
}

async function submitTimeperiodForm(e, isEdit) {
    e.preventDefault();
    const btn = document.getElementById('tpSubmitBtn');
    btn.disabled = true;
    btn.textContent = '검증 및 반영 중...';

    const dayKeys = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const days = {};
    dayKeys.forEach(k => {
        const v = document.getElementById(`tpDay_${k}`)?.value.trim();
        if (v) days[k] = v;
    });

    const data = {
        timeperiod_name: document.getElementById('tpNameInput').value.trim(),
        alias: document.getElementById('tpAliasInput').value.trim(),
        days: days,
        is_edit: isEdit
    };

    try {
        const res = await fetch('api.php?action=save_timeperiod', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const json = await res.json();
        closeModal();
        if (json.success) {
            showToast(json.message, 'success');
            loadTimeperiodsConfigView();
        } else {
            showToast(json.message || '저장 실패', 'error');
        }
    } catch (err) {
        btn.disabled = false;
        btn.textContent = '저장 및 반영';
        showToast('저장 중 오류: ' + err.message, 'error');
    }
}

async function deleteTimeperiod(name) {
    if (!confirm(`Timeperiod '${name}'을(를) 정말 삭제하시겠습니까?\n주의: 다른 호스트나 서비스에서 참조 중인 경우 삭제 후 오류가 발생할 수 있습니다.`)) {
        return;
    }

    try {
        const res = await fetch('api.php?action=delete_timeperiod', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ timeperiod_name: name })
        });
        const json = await res.json();
        if (json.success) {
            showToast(json.message, 'success');
            loadTimeperiodsConfigView();
        } else {
            showToast(json.message || '삭제 실패', 'error');
        }
    } catch (e) {
        showToast('삭제 중 오류: ' + e.message, 'error');
    }
}

async function loadConfigView() {
    const container = document.getElementById('view-config');

    container.innerHTML = `
        <div class="filter-bar">
            <div class="segmented-control">
                <button class="segment-btn ${configTab === 'hostgroups' ? 'active' : ''}" onclick="switchConfigSubTab('hostgroups')">
                    호스트그룹 관리
                </button>
                <button class="segment-btn ${configTab === 'hosts' ? 'active' : ''}" onclick="switchConfigSubTab('hosts')">
                    새 호스트 등록
                </button>
                <button class="segment-btn ${configTab === 'commands' ? 'active' : ''}" onclick="switchConfigSubTab('commands')">
                    커맨드 관리
                </button>
                <button class="segment-btn ${configTab === 'timeperiods' ? 'active' : ''}" onclick="switchConfigSubTab('timeperiods')">
                    점검 시간대(Timeperiods)
                </button>
                <button class="segment-btn ${configTab === 'settings' ? 'active' : ''}" onclick="switchConfigSubTab('settings')">
                    전역 설정
                </button>
                <button class="segment-btn ${configTab === 'global' ? 'active' : ''}" onclick="switchConfigSubTab('global')">
                    전체 알람 & 프로세스 제어
                </button>
                <button class="segment-btn ${configTab === 'audit' ? 'active' : ''}" onclick="switchConfigSubTab('audit')">
                    감사 로그 & 작업 원복
                </button>
                <button class="segment-btn ${configTab === 'verify' ? 'active' : ''}" onclick="switchConfigSubTab('verify')">
                    사전 검증 & 리로드
                </button>
            </div>
        </div>

        <div id="configSubTabContent"></div>
    `;

    renderConfigSubTab();
}

function switchConfigSubTab(tab) {
    clearAllSelections();
    configTab = tab;
    loadConfigView();
}

async function renderConfigSubTab() {
    const content = document.getElementById('configSubTabContent');
    if (!content) return;

    if (configTab === 'hostgroups') {
        content.innerHTML = '<div class="toss-card p-6 text-center text-muted">호스트그룹 설정 로딩 중...</div>';
        try {
            const res = await fetch('api.php?action=get_hostgroups_config');
            const json = await res.json();
            if (!json.success) return;
            AppState.cachedData.hostgroupsConfig = json.hostgroups;
            renderHostgroupConfigTable(json.hostgroups);
        } catch (e) {
            content.innerHTML = `<div class="toss-card p-6 text-center text-red-600">오류: ${e.message}</div>`;
        }
    } else if (configTab === 'hosts') {
        try {
            await refreshNagiosPaths();
        } catch (error) {
            if (configTab === 'hosts') showToast(error.message, 'error');
        }
        if (configTab === 'hosts' && content.isConnected) renderAddHostForm();
    } else if (configTab === 'commands') {
        loadCommandsConfigView();
    } else if (configTab === 'timeperiods') {
        loadTimeperiodsConfigView();
    } else if (configTab === 'settings') {
        renderGlobalSettingsPanel();
    } else if (configTab === 'global') {
        renderGlobalControlsPanel();
    } else if (configTab === 'audit') {
        renderAuditLogsPanel();
    } else if (configTab === 'verify') {
        renderVerifyReloadPanel();
    }
}

/* --- Hostgroup Config Table & Interactive Editor (Issue 7) --- */

let hostgroupsConfigSearch = '';

function renderHostgroupConfigTable(groups) {
    const content = document.getElementById('configSubTabContent');
    const filtered = (groups || []).filter(g => {
        if (!hostgroupsConfigSearch) return true;
        const q = hostgroupsConfigSearch.trim().toLowerCase();
        return (g.hostgroup_name && g.hostgroup_name.toLowerCase().includes(q)) ||
               (g.alias && g.alias.toLowerCase().includes(q)) ||
               (g.notes && g.notes.toLowerCase().includes(q));
    });

    content.innerHTML = `
        <div class="filter-bar config-list-toolbar">
            <div style="display: flex; gap: 8px; align-items: center;">
                <span class="text-sub font-semibold" style="font-size: 13px;">
                    총 ${groups.length}개 그룹 ${hostgroupsConfigSearch ? `(검색 결과: ${filtered.length}개)` : ''}
                </span>
                <button class="btn btn-primary btn-sm" onclick="openHostgroupModal()">
                    + 새 호스트그룹 추가
                </button>
            </div>
            <form class="config-toolbar-search" role="search" aria-label="호스트그룹 설정 검색"
                onsubmit="event.preventDefault(); filterHostgroupConfigTable(this.querySelector('input').value)">
                <div class="search-input-wrap">
                <span class="search-icon">
                    <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                </span>
                <input type="text" id="hgConfigSearchInput" class="search-input" placeholder="호스트그룹명, 별칭, 메모 검색..."
                    value="${escapeHtml(hostgroupsConfigSearch)}"
                    aria-label="호스트그룹명, 별칭, 메모 검색">
                </div>
                <button type="submit" class="btn btn-primary btn-sm">검색</button>
            </form>
        </div>

        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>호스트그룹 설정 목록</span>
                </div>
            </div>
            <div class="toss-table-wrap">
                <table class="toss-table">
                    <thead>
                        <tr style="font-size: 13.5px;">
                            <th style="width:40px;"><input type="checkbox" class="custom-checkbox" data-select-all="hostgroup" aria-label="표시된 호스트그룹 모두 선택" onchange="selectAllVisibleInView('hostgroup')"></th>
                            <th style="width: 220px; font-size: 13.5px;">호스트그룹 이름</th>
                            <th style="width: 240px; font-size: 13.5px;">별칭 (Alias)</th>
                            <th style="width: 130px; font-size: 13.5px;">소속 호스트 수</th>
                            <th style="font-size: 13.5px;">메모</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${filtered.length === 0 ? '<tr><td colspan="5" class="text-center p-8 text-muted" style="font-size: 14px;">일치하는 호스트그룹이 없습니다.</td></tr>' :
                            filtered.map(g => `
                                <tr class="selectable-row" style="font-size:14px;cursor:pointer;"
                                    onclick="if (!event.target.closest('button,input,label,a')) this.querySelector('input').click()">
                                    <td><input type="checkbox" class="custom-checkbox" data-select-type="hostgroup"
                                        data-target-key="hostgroup:${escapeHtml(g.hostgroup_name)}" data-host="${escapeHtml(g.hostgroup_name)}"
                                        aria-label="${escapeHtml(g.hostgroup_name)} 선택"
                                        onchange="toggleTargetSelection(this.dataset.targetKey, 'hostgroup', this.dataset.host, '', this.checked, false, false); highlightRow(this)"></td>
                                    <td><button type="button" class="config-name-link font-bold" data-name="${escapeHtml(g.hostgroup_name)}" onclick="editHostgroup(this.dataset.name)">${escapeHtml(g.hostgroup_name)}</button></td>
                                    <td style="font-size: 14px; font-weight: 500;">${escapeHtml(g.alias || '')}</td>
                                    <td><span class="pill pill-pending" style="font-size: 12.5px; padding: 2px 8px;">${(g.members_list || []).length}대</span></td>
                                    <td class="text-sub" style="font-size: 13.5px;">${escapeHtml(g.notes || '-')}</td>
                                </tr>
                            `).join('')
                        }
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function filterHostgroupConfigTable(q) {
    if (q === hostgroupsConfigSearch) return;
    const cursor = document.getElementById('hgConfigSearchInput').selectionStart;
    clearAllSelections();
    hostgroupsConfigSearch = q;
    renderHostgroupConfigTable(AppState.cachedData.hostgroupsConfig || []);
    const search = document.getElementById('hgConfigSearchInput');
    search.focus();
    search.setSelectionRange(cursor, cursor);
}

async function openHostgroupTimeperiodModal(hgName) {
    const groups = AppState.cachedData.hostgroupsConfig || [];
    const g = groups.find(item => item.hostgroup_name === hgName);
    const members = g ? (g.members_list || []) : [];

    // Ensure timeperiods are loaded
    if (!timeperiodsCache || timeperiodsCache.length === 0) {
        try {
            const res = await fetch('api.php?action=get_timeperiods');
            const json = await res.json();
            if (json.success) timeperiodsCache = json.timeperiods || [];
        } catch (e) {}
    }

    const tpOptions = timeperiodsCache.map(tp => `<option value="${escapeHtml(tp.timeperiod_name)}">${escapeHtml(tp.timeperiod_name)} (${escapeHtml(tp.alias || '')})</option>`).join('');

    const html = `
        <div class="modal-card" style="max-width: 540px;">
            <div class="modal-title">호스트그룹 Timeperiod 일괄 적용</div>
            <div class="modal-desc">
                호스트그룹 <strong>${escapeHtml(hgName)}</strong> 소속 <strong>${members.length}대</strong>의 호스트 및 서비스에 점검 주기 및 알람 발송 시간대를 일괄 반영합니다.
            </div>

            <form id="hgTimeperiodForm" onsubmit="submitHostgroupTimeperiodForm(event, '${escapeHtml(hgName)}')">
                <div class="modal-form-group">
                    <label class="modal-form-label">점검 시간대 (check_period) *</label>
                    <select id="hgCheckPeriodSelect" class="modal-input" required>
                        <option value="">점검 시간대 선택</option>
                        ${tpOptions}
                    </select>
                    <div style="font-size:11.5px;color:var(--toss-text-sub);margin-top:4px;">
                        호스트가 능동적으로 상태 점검을 수행하는 시간대입니다. (기본: 24x7)
                    </div>
                </div>

                <div class="modal-form-group">
                    <label class="modal-form-label">알람 발송 시간대 (notification_period) *</label>
                    <select id="hgNotifPeriodSelect" class="modal-input" required>
                        <option value="">알람 발송 시간대 선택</option>
                        ${tpOptions}
                    </select>
                    <div style="font-size:11.5px;color:var(--toss-text-sub);margin-top:4px;">
                        장애 발생 시 담당자에게 알람(SMS/메일 등)을 발송하는 허용 시간대입니다.
                    </div>
                </div>

                <div class="modal-form-group">
                    <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;cursor:pointer;">
                        <input type="checkbox" id="hgApplyServicesCb" class="custom-checkbox" checked>
                        <span>소속 호스트의 모든 하위 서비스에도 동일하게 일괄 적용</span>
                    </label>
                </div>

                <div class="modal-actions">
                    <button type="button" class="btn btn-secondary" onclick="closeModal()">취소</button>
                    <button type="submit" id="hgTpSubmitBtn" class="btn btn-primary">일괄 적용 및 리로드</button>
                </div>
            </form>
        </div>
    `;

    openConfigModal(html);
}

async function submitHostgroupTimeperiodForm(e, hgName) {
    e.preventDefault();
    const btn = document.getElementById('hgTpSubmitBtn');
    btn.disabled = true;
    btn.textContent = '적용 및 검증 중...';

    const checkPeriod = document.getElementById('hgCheckPeriodSelect').value;
    const notifPeriod = document.getElementById('hgNotifPeriodSelect').value;
    const applyServices = document.getElementById('hgApplyServicesCb').checked;

    try {
        const res = await fetch('api.php?action=apply_hostgroup_timeperiod', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                hostgroup_name: hgName,
                check_period: checkPeriod,
                notification_period: notifPeriod,
                apply_services: applyServices
            })
        });
        const json = await res.json();
        closeModal();

        if (json.success) {
            showToast(json.message, 'success');
        } else {
            showToast(json.message || 'Timeperiod 적용 실패', 'error');
        }
    } catch (err) {
        btn.disabled = false;
        btn.textContent = '일괄 적용 및 리로드';
        showToast('오류 발생: ' + err.message, 'error');
    }
}

// Global active host tags in modal
let currentModalHostMembers = [];

async function openHostgroupModal(editGroup = null) {
    if (!timeperiodsCache || timeperiodsCache.length === 0) {
        try {
            const res = await fetch('api.php?action=get_timeperiods');
            const json = await res.json();
            if (json.success && json.timeperiods) {
                timeperiodsCache = json.timeperiods;
            }
        } catch (e) {}
    }

    const isEdit = !!editGroup;
    const title = isEdit ? '호스트그룹 편집' : '새 호스트그룹 추가';
    const name = editGroup ? editGroup.hostgroup_name : '';
    const alias = editGroup ? editGroup.alias : '';
    const notes = editGroup ? (editGroup.notes || '') : '';

    currentModalHostMembers = editGroup ? [...(editGroup.members_list || [])] : [];

    const tpOptions = (timeperiodsCache || []).map(tp => `<option value="${escapeHtml(tp.timeperiod_name)}">${escapeHtml(tp.timeperiod_name)} (${escapeHtml(tp.alias || '')})</option>`).join('');

    const html = `
        <div class="drawer-panel" role="dialog" aria-modal="true" aria-labelledby="hostgroupDrawerTitle">
            <div class="drawer-header">
                <h2 class="drawer-title" id="hostgroupDrawerTitle">${title}</h2>
                <button type="button" class="drawer-close-btn" onclick="closeModal()" aria-label="닫기">×</button>
            </div>
            <div class="drawer-body">
            <form id="hostgroupForm" onsubmit="submitHostgroupForm(event, ${isEdit})">
                <div class="modal-form-group">
                    <label class="modal-form-label" style="font-size: 13.5px;">호스트그룹 이름 *</label>
                    <input type="text" id="hgNameInput" class="modal-input" required value="${escapeHtml(name)}" ${isEdit ? 'readonly style="background:var(--toss-bg, #f1f5f9); font-weight:700;"' : ''} placeholder="예: web_servers">
                </div>
                <div class="modal-form-group">
                    <label class="modal-form-label" style="font-size: 13.5px;">별칭 (Alias) *</label>
                    <input type="text" id="hgAliasInput" class="modal-input" required value="${escapeHtml(alias)}" placeholder="예: 운영 웹서버 그룹">
                </div>
                <div class="modal-form-group">
                    <label class="modal-form-label" style="font-size: 13.5px;">메모 (Notes)</label>
                    <input type="text" id="hgNotesInput" class="modal-input" value="${escapeHtml(notes)}" placeholder="예: 담당 부서명 또는 고객사명">
                </div>

                <!-- 시간대(Timeperiod) 일괄 설정 영역 (Issue: 편집 안으로 통합) -->
                <div class="modal-form-group" style="background: var(--toss-card-hover, #f8fafc); border: 1px solid var(--toss-border, #e2e8f0); border-radius: 10px; padding: 14px; margin-top: 14px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                        <strong style="font-size: 13.5px; color: var(--toss-text-main);">점검 및 알림 시간대(Timeperiod) 일괄 설정</strong>
                        <span class="text-xs text-sub">선택 시 소속 호스트에 자동 반영</span>
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 10px;">
                        <div>
                            <label class="modal-form-label" style="font-size: 12.5px; margin-bottom: 4px;">점검 시간대 (check_period)</label>
                            <select id="modalHgCheckPeriodSelect" class="modal-input" style="font-size: 12.5px; height: 34px;">
                                <option value="">변경 안 함 (기존 설정 유지)</option>
                                ${tpOptions}
                            </select>
                        </div>
                        <div>
                            <label class="modal-form-label" style="font-size: 12.5px; margin-bottom: 4px;">알람 시간대 (notification_period)</label>
                            <select id="modalHgNotifPeriodSelect" class="modal-input" style="font-size: 12.5px; height: 34px;">
                                <option value="">변경 안 함 (기존 설정 유지)</option>
                                ${tpOptions}
                            </select>
                        </div>
                    </div>
                    <label style="display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--toss-text-sub); cursor: pointer;">
                        <input type="checkbox" id="modalHgApplyServicesCb" class="custom-checkbox" checked>
                        <span>소속 호스트의 모든 하위 서비스에도 동일하게 일괄 적용</span>
                    </label>
                </div>

                <!-- Issue 7: Interactive Host Add / Delete UI -->
                <div class="modal-form-group">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <label class="modal-form-label" style="font-size: 13.5px; margin-bottom: 0;">소속 호스트 목록 (<span id="modalHostCount">${currentModalHostMembers.length}</span>대)</label>
                        <span class="text-xs text-sub">칩 클릭 시 삭제</span>
                    </div>

                    <div id="modalHostTags" class="host-tags-container"></div>

                    <!-- Host Add Picker with Live Filter & Scroll List -->
                    <div style="margin-top: 10px;">
                        <label class="modal-form-label" style="font-size: 12.5px; margin-bottom: 4px;">호스트 검색 & 스크롤 리스트에서 클릭하여 추가</label>
                        <div style="display: flex; gap: 8px; margin-bottom: 6px;">
                            <input type="text" id="addHostSearchInput" class="modal-input" placeholder="호스트 이름 검색 (실시간 필터링)..." style="flex: 1;" oninput="filterModalHostList()">
                            <button type="button" class="btn btn-secondary btn-sm" onclick="addHostTagFromInput()">직접 입력 추가</button>
                        </div>
                        <div id="modalHostScrollPicker" class="host-scroll-picker"></div>
                    </div>
                </div>

                ${isEdit ? `
                <fieldset class="modal-form-group" style="border:1px solid var(--toss-border);border-radius:8px;padding:12px;">
                    <legend class="modal-form-label">소속 호스트 점검 주기 일괄 적용</legend>
                    <p class="text-sub text-xs">저장된 구성원 ${(editGroup.members_list || []).length}대에 적용합니다. 비워둔 항목은 기존 값이나 상속을 유지합니다.</p>
                    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-block:8px;">
                        <label class="modal-form-label">정상 점검 주기 (분)
                            <input type="number" id="groupCheckInterval" class="modal-input" min="0.01" step="any" placeholder="변경 안 함">
                        </label>
                        <label class="modal-form-label">실패 후 재검사 주기 (분)
                            <input type="number" id="groupRetryInterval" class="modal-input" min="0.01" step="any" placeholder="변경 안 함">
                        </label>
                    </div>
                    <label><input type="checkbox" id="groupApplyServiceIntervals" class="custom-checkbox"> 같은 호스트에 개별 등록된 서비스에도 적용</label>
                    <div style="margin-top:8px;"><button type="button" class="btn btn-secondary btn-sm" onclick="applyGroupIntervals(this)">점검 주기 일괄 적용</button></div>
                    <p role="status" id="groupIntervalResult" class="text-sub text-xs"></p>
                </fieldset>` : ''}
                <div class="modal-actions">
                    <button type="button" class="btn btn-secondary" onclick="closeModal()">취소</button>
                    <button type="submit" id="hgSubmitBtn" class="btn btn-primary">저장 및 반영</button>
                </div>
            </form>
            </div>
        </div>
    `;

    closeModal();
    openConfigModal(html).classList.add('drawer-overlay');

    renderModalHostTags();
    initModalHostPicker();

    // Enter in host search input adds host tag directly
    const input = document.getElementById('addHostSearchInput');
    if (input) {
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                addHostTagFromInput();
            }
        });
    }
}


async function applyGroupIntervals(button) {
    const check = document.getElementById('groupCheckInterval');
    const retry = document.getElementById('groupRetryInterval');
    const result = document.getElementById('groupIntervalResult');
    const name = document.getElementById('hgNameInput').value;
    const applyServices = document.getElementById('groupApplyServiceIntervals').checked;
    if (!check.reportValidity() || !retry.reportValidity()) return;
    if (!check.value && !retry.value) {
        result.textContent = '변경할 주기를 입력해 주세요.';
        return;
    }

    const group = AppState.cachedData.hostgroupsConfig.find(item => item.hostgroup_name === name);
    const count = group?.members_list?.length || 0;
    if (!confirm(`저장된 구성원 ${count}대${applyServices ? '와 개별 서비스' : ''}에 입력한 점검 주기를 적용할까요?`)) return;
    button.disabled = true;
    result.textContent = 'Nagios 설정을 검증하고 있습니다…';
    try {
        const response = await fetch('api.php?action=apply_hostgroup_intervals', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                hostgroup_name: name, check_interval: check.value, retry_interval: retry.value, apply_services: applyServices
            })
        });
        const data = await response.json();
        result.textContent = data.message || '결과를 확인할 수 없습니다.';
    } catch (error) {
        result.textContent = '요청 실패: ' + error.message;
    } finally {
        button.disabled = false;
    }
}

async function initModalHostPicker() {
    if (!AppState.cachedData.allHostNames || AppState.cachedData.allHostNames.length === 0) {
        try {
            const res = await fetch('api.php?action=hosts&limit=1000');
            const json = await res.json();
            if (json.success && json.hosts) {
                AppState.cachedData.allHostNames = json.hosts.map(h => h.host_name).sort();
            }
        } catch (e) {}
    }
    filterModalHostList();
}

function filterModalHostList() {
    const picker = document.getElementById('modalHostScrollPicker');
    if (!picker) return;
    const input = document.getElementById('addHostSearchInput');
    const q = (input ? input.value : '').toLowerCase().trim();

    const allHosts = AppState.cachedData.allHostNames || [];
    const filtered = allHosts.filter(h => !q || h.toLowerCase().includes(q));

    if (filtered.length === 0) {
        picker.innerHTML = '<div class="text-muted text-xs p-3 text-center">일치하는 호스트가 없습니다.</div>';
        return;
    }

    picker.innerHTML = filtered.slice(0, 150).map(h => {
        const isAdded = currentModalHostMembers.includes(h);
        return `
            <div class="host-picker-item ${isAdded ? 'added' : ''}" onclick="${isAdded ? '' : `addHostTagDirectly('${escapeHtml(h)}')`}">
                <span>${escapeHtml(h)}</span>
                <span style="font-size: 11px;">${isAdded ? '추가됨' : '+ 추가'}</span>
            </div>
        `;
    }).join('') + (filtered.length > 150 ? `<div class="text-xs text-sub text-center p-2">외 ${filtered.length - 150}대... 검색어를 입력하여 좁혀보세요.</div>` : '');
}

function addHostTagDirectly(name) {
    if (!currentModalHostMembers.includes(name)) {
        currentModalHostMembers.push(name);
        renderModalHostTags();
        filterModalHostList();
    }
}

function renderModalHostTags() {
    const box = document.getElementById('modalHostTags');
    const counter = document.getElementById('modalHostCount');
    if (!box) return;

    if (counter) counter.textContent = currentModalHostMembers.length;

    if (currentModalHostMembers.length === 0) {
        box.innerHTML = '<span class="text-xs text-muted" style="align-self: center;">지정된 호스트가 없습니다. 아래에서 호스트를 선택해 추가하세요.</span>';
        return;
    }

    box.innerHTML = currentModalHostMembers.map((h, i) => `
        <span class="host-tag-chip">
            <span>${escapeHtml(h)}</span>
            <span class="host-tag-chip-remove" onclick="removeHostTag(${i})">×</span>
        </span>
    `).join('');
}

function addHostTagFromInput() {
    const input = document.getElementById('addHostSearchInput');
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;

    if (!currentModalHostMembers.includes(val)) {
        currentModalHostMembers.push(val);
        renderModalHostTags();
    }
    input.value = '';
}

function removeHostTag(index) {
    currentModalHostMembers.splice(index, 1);
    renderModalHostTags();
    filterModalHostList();
}

async function editHostgroup(name) {
    if (!timeperiodsCache || timeperiodsCache.length === 0) {
        try {
            const res = await fetch('api.php?action=get_timeperiods');
            const json = await res.json();
            if (json.success) timeperiodsCache = json.timeperiods || [];
        } catch (e) {}
    }
    if (AppState.currentTab === 'hostgroups') await loadTemplatesAndHostsCache();
    const g = AppState.cachedData.hostgroupsConfig.find(item => item.hostgroup_name === name);
    if (g) openHostgroupModal(g);
    else showToast('편집할 그룹을 찾을 수 없습니다', '설정 관리 목록에서 그룹을 확인해 주세요.', 'warning');
}

async function submitHostgroupForm(e, isEdit) {
    e.preventDefault();
    const btn = document.getElementById('hgSubmitBtn');
    btn.disabled = true;
    btn.textContent = '검증 및 반영 중...';

    const hgName = document.getElementById('hgNameInput').value.trim();
    const checkPeriod = document.getElementById('modalHgCheckPeriodSelect')?.value || '';
    const notifPeriod = document.getElementById('modalHgNotifPeriodSelect')?.value || '';
    const applyServices = document.getElementById('modalHgApplyServicesCb')?.checked ?? true;

    const data = {
        hostgroup_name: hgName,
        alias: document.getElementById('hgAliasInput').value.trim(),
        members: currentModalHostMembers,
        notes: document.getElementById('hgNotesInput').value.trim(),
        is_edit: isEdit
    };

    try {
        const res = await fetch('api.php?action=save_hostgroup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const json = await res.json();
        if (json.success) {
            let scheduleError = '';
            if (checkPeriod || notifPeriod) {
                try {
                    const response = await fetch('api.php?action=apply_hostgroup_timeperiod', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            hostgroup_name: hgName,
                            check_period: checkPeriod,
                            notification_period: notifPeriod,
                            apply_services: applyServices
                        })
                    });
                    const applied = await response.json();
                    if (!response.ok || !applied.success) scheduleError = applied.message || '시간대를 적용하지 못했습니다.';
                } catch (error) {
                    scheduleError = error.message;
                }
            }
            closeModal();
            if (scheduleError) {
                showToast('그룹 저장 완료 · 시간대 적용 실패', scheduleError, 'warning');
            } else {
                showToast('설정 저장 완료', json.message + (checkPeriod || notifPeriod ? ' (시간대 일괄 적용 완료)' : ''), 'success');
            }
            clearAllSelections();
            loadCurrentTabData();
        } else {
            showToast('설정 검증 실패', json.message, 'error');
        }
    } catch (err) {
        showToast('통신 오류', err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '저장 및 반영';
    }
}

/* --- Command Config Table & Full Recognition (Issue 3) --- */

async function loadCommandsConfigView() {
    const content = document.getElementById('configSubTabContent');
    content.innerHTML = '<div class="toss-card p-6 text-center text-muted">커맨드 설정 로딩 중...</div>';

    try {
        const res = await fetch('api.php?action=get_commands_config');
        const json = await res.json();
        if (!json.success) return;

        AppState.cachedData.commandsConfig = json.commands;
        renderCommandsConfigUI();
    } catch (e) {
        content.innerHTML = `<div class="toss-card p-6 text-center text-red-600">오류: ${e.message}</div>`;
    }
}

function renderCommandsConfigUI() {
    const content = document.getElementById('configSubTabContent');
    const f = AppState.filters.commands;
    const all = AppState.cachedData.commandsConfig || [];

    const search = f.search.toLowerCase();
    const filtered = all.filter(c => {
        if (!search) return true;
        return (c.command_name && c.command_name.toLowerCase().includes(search)) ||
               (c.command_line && c.command_line.toLowerCase().includes(search));
    });

    const total = filtered.length;
    const totalPages = Math.ceil(total / f.limit) || 1;
    const offset = (f.page - 1) * f.limit;
    const pageItems = filtered.slice(offset, offset + f.limit);

    content.innerHTML = `
        <div class="filter-bar config-list-toolbar">
            <div style="font-size: 13px; color: var(--toss-text-sub);">
                총 <strong>${total.toLocaleString()}</strong>개 커맨드 (전체 ${all.length.toLocaleString()}개 중)
            </div>
            <div class="config-toolbar-search">
                <div class="search-input-wrap">
                    <span class="search-icon">
                        <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </span>
                    <input type="text" id="cmdsSearchInput" class="search-input" placeholder="커맨드 이름 또는 명령어 검색..."
                        value="${escapeHtml(f.search)}"
                        onkeydown="if(event.key==='Enter') applyCommandsSearch()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyCommandsSearch()">검색</button>
            </div>
        </div>

        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>커맨드 설정 목록</span>
                </div>
                <button class="btn btn-primary btn-sm" onclick="openCommandModal()">
                    커맨드 추가
                </button>
            </div>
            <div class="toss-table-wrap">
                <table class="toss-table">
                    <thead>
                        <tr>
                            <th style="width: 260px;">커맨드 이름 (command_name)</th>
                            <th>실행 명령어 (command_line)</th>
                            <th style="width: 140px;">관리</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${pageItems.map(c => `
                            <tr>
                                <td class="font-bold text-blue-600">${escapeHtml(c.command_name)}</td>
                                <td class="font-mono text-xs truncate" style="max-width: 480px;" title="${escapeHtml(c.command_line)}">${escapeHtml(c.command_line)}</td>
                                <td>
                                    <div style="display: flex; gap: 4px;">
                                        <button class="btn btn-secondary btn-sm" onclick="editCommand('${escapeHtml(c.command_name)}')">설정 편집</button>
                                        <button class="btn btn-danger btn-sm" onclick="deleteCommand('${escapeHtml(c.command_name)}')">삭제</button>
                                    </div>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            <div class="toss-card-body" id="commandsPagination"></div>
        </div>
    `;

    renderPagination('commandsPagination', f.page, totalPages, (p) => {
        AppState.filters.commands.page = p;
        renderCommandsConfigUI();
    });
}

let cmdSearchTimeout = null;
function debounceCommandsSearch(val) {
    AppState.filters.commands._draft = val;
}

function applyCommandsSearch() {
    const input = document.getElementById('cmdsSearchInput');
    AppState.filters.commands.search = (input ? input.value : AppState.filters.commands._draft || '').trim();
    AppState.filters.commands.page = 1;
    renderCommandsConfigUI();
}

function openCommandModal(editCmd = null) {
    const isEdit = !!editCmd;
    const title = isEdit ? '커맨드 수정' : '새 커맨드 추가';
    const name = editCmd ? editCmd.command_name : '';
    const line = editCmd ? editCmd.command_line : '';

    const html = `
        <div class="modal-card">
            <div class="modal-title">${title}</div>
            <div class="modal-desc">Nagios commands.cfg에 등록되는 점검 또는 노티 커맨드입니다.</div>

            <form id="commandForm" onsubmit="submitCommandForm(event, ${isEdit})">
                <div class="modal-form-group">
                    <label class="modal-form-label">커맨드 이름 *</label>
                    <input type="text" id="cmdNameInput" class="modal-input" required value="${escapeHtml(name)}" ${isEdit ? 'readonly style="background:var(--toss-bg, #f1f5f9);"' : ''} placeholder="예: check_custom_ping">
                </div>
                <div class="modal-form-group">
                    <label class="modal-form-label">커맨드 라인 *</label>
                    <textarea id="cmdLineInput" class="modal-input font-mono text-xs" rows="3" required placeholder="예: $USER1$/check_nrpe -H $HOSTADDRESS$ -c $ARG1$">${escapeHtml(line)}</textarea>
                </div>
                <div class="modal-actions">
                    <button type="button" class="btn btn-secondary" onclick="closeModal()">취소</button>
                    <button type="submit" id="cmdSubmitBtn" class="btn btn-primary">저장 및 반영</button>
                </div>
            </form>
        </div>
    `;

    openConfigModal(html);
}

function editCommand(name) {
    const c = AppState.cachedData.commandsConfig.find(item => item.command_name === name);
    if (c) openCommandModal(c);
}

async function submitCommandForm(e, isEdit) {
    e.preventDefault();
    const btn = document.getElementById('cmdSubmitBtn');
    btn.disabled = true;
    btn.textContent = '검증 및 반영 중...';

    const data = {
        command_name: document.getElementById('cmdNameInput').value.trim(),
        command_line: document.getElementById('cmdLineInput').value.trim(),
        is_edit: isEdit
    };

    try {
        const res = await fetch('api.php?action=save_command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const json = await res.json();
        if (json.success) {
            closeModal();
            showToast('커맨드 저장 완료', json.message, 'success');
            setTimeout(loadCommandsConfigView, 500);
        } else {
            showToast('설정 검증 실패', json.message, 'error');
        }
    } catch (err) {
        showToast('통신 오류', err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '저장 및 반영';
    }
}

async function deleteCommand(name) {
    if (!confirm(`커맨드 '${name}'을(를) 삭제하시겠습니까?`)) return;

    try {
        const res = await fetch('api.php?action=delete_command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command_name: name })
        });
        const json = await res.json();
        if (json.success) {
            showToast('삭제 완료', json.message, 'success');
            setTimeout(loadCommandsConfigView, 500);
        } else {
            showToast('삭제 실패', json.message, 'error');
        }
    } catch (e) {
        showToast('오류', e.message, 'error');
    }
}

/* --- Add Host Form: OS-aware, dynamic service builder --- */

// Default service presets per OS type
const HOST_SERVICE_PRESETS = {
    linux: (port) => [
        { desc: 'PING',               cmd: 'check_ping!3000.0,80%!5000.0,100%',      enabled: true  },
        { desc: 'SSH',                cmd: 'check_ssh',                               enabled: true  },
        { desc: 'CPU Usage',          cmd: `check_nrpe_${port}!check_cpu_usage`,      enabled: true  },
        { desc: 'Memory Usage',       cmd: `check_nrpe_${port}!check_mem_usage`,      enabled: true  },
        { desc: 'Disk / (Root)',      cmd: `check_nrpe_${port}!check_root`,           enabled: true  },
        { desc: 'Uptime',             cmd: `check_nrpe_${port}!check_uptime`,         enabled: true  },
        { desc: 'Users',              cmd: `check_nrpe_${port}!check_users`,          enabled: false },
        { desc: 'HTTP',               cmd: 'check_http',                              enabled: false },
    ],
    windows: (nscPort, useNrpe, nrpePort) => [
        { desc: 'RDP Port (3389)',    cmd: 'check-3389',                             enabled: true  },
        { desc: 'Uptime (check_nt)',  cmd: `check_nt!UPTIME`,                          enabled: true  },
        { desc: 'CPU Load (check_nt)', cmd: `check_nt!CPULOAD!-l 5,80,90`,              enabled: true  },
        { desc: 'Memory (check_nt)',  cmd: `check_nt!MEMUSE!-w 80 -c 90`,              enabled: true  },
        { desc: 'Disk C: (check_nt)', cmd: `check_nt!USEDDISKSPACE!-l c -w 80 -c 90`,  enabled: true  },
        { desc: 'Client Version',     cmd: `check_nt!CLIENTVERSION`,                   enabled: false },
        ...(useNrpe ? [
            { desc: 'CPU (NRPE conf)', cmd: `check_nrpe_${nrpePort}!check_cpu`,        enabled: false },
            { desc: 'Mem (NRPE conf)', cmd: `check_nrpe_${nrpePort}!check_mem`,        enabled: false },
            { desc: 'Disk C: (NRPE)',  cmd: `check_nrpe_${nrpePort}!check_driveC`,     enabled: false },
        ] : []),
    ],
};

let _addHostServiceRows = [];

async function loadQuickEditHostOptions(datalist) {
    let page = 1;
    try {
        while (datalist.isConnected) {
            const response = await fetch('api.php?action=hosts&limit=200&page=' + page);
            const data = await response.json();
            if (!data.success || !Array.isArray(data.hosts)) throw new Error('Host list unavailable');
            const options = data.hosts.map(host => {
                const label = host.alias === host.host_name ? '' : (host.alias || '');
                return new Option(label, host.host_name);
            });
            datalist.append(...options);
            if (page >= (data.total_pages || 1)) return;
            page++;
        }
    } catch (error) {
        if (datalist.isConnected) showToast('호스트 검색 목록을 모두 불러오지 못했습니다.', 'error');
    }
}

function submitQuickEditHost(event) {
    event.preventDefault();
    const host = event.currentTarget.elements.host.value.trim();
    if (host) openHostConfigDrawer(host);
}

function renderAddHostForm() {
    const content = document.getElementById('configSubTabContent');
    const templates = AppState.cachedData.templates?.host_templates || ['check-host-22', 'check-host-3389', 'linux-server', 'windows-server'];
    const defaultTemplate = templates.includes('check-host-22') ? 'check-host-22'
        : (templates.includes('check-host') ? 'check-host'
        : (templates.includes('check-host-alive') ? 'check-host-alive'
        : (templates.includes('linux-server') ? 'linux-server' : (templates[0] || 'check-host-22'))));
    const hostgroups = AppState.cachedData.hostgroupsConfig || [];
    const monitorDirs = AppState.cachedData.monitorDirs || [];

    // init preset rows for linux
    _addHostServiceRows = HOST_SERVICE_PRESETS.linux(60001).map((r, i) => ({ ...r, id: i }));

    content.innerHTML = `
        <div class="toss-card">
            <div class="toss-card-header" style="flex-wrap:wrap;gap:12px;display:flex;align-items:center;justify-content:space-between;">
                <div class="toss-card-title"><span>새 호스트 등록</span></div>
                <form style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;" onsubmit="submitQuickEditHost(event)">
                    <label for="quickEditHostInput" class="text-xs text-sub" style="font-weight:600;">기존 호스트 설정 편집</label>
                    <input type="text" id="quickEditHostInput" name="host" list="allHostsDatalist" autocomplete="off" required
                        class="modal-input font-mono" style="width:200px;height:32px;font-size:12px;padding:4px 8px;" placeholder="호스트명 또는 별칭 검색">
                    <datalist id="allHostsDatalist"></datalist>
                    <button type="submit" class="btn btn-secondary btn-sm" style="height:32px;padding:0 10px;font-size:12px;display:inline-flex;align-items:center;gap:4px;">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width: 12px; height: 12px;"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                        <span>설정 열기</span>
                    </button>
                </form>
            </div>
            <div class="toss-card-body" style="max-width: 760px;">
                <form id="addHostForm" onsubmit="submitAddHostForm(event)">

                    <!-- ── 기본 정보 ── -->
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
                        <div class="modal-form-group">
                            <label class="modal-form-label">호스트 이름 (host_name) *</label>
                            <input type="text" id="newHostName" class="modal-input" required placeholder="예: web-server-01">
                        </div>
                        <div class="modal-form-group">
                            <label class="modal-form-label">별칭 (Alias)</label>
                            <input type="text" id="newHostAlias" class="modal-input" placeholder="예: 운영 웹서버 #1">
                        </div>
                    </div>

                    <div class="modal-form-group">
                        <label class="modal-form-label">IP 주소 / 도메인 (Address) *</label>
                        <input type="text" id="newHostAddr" class="modal-input font-mono" required
                            placeholder="예: 192.0.2.10, localhost">
                    </div>

                    <!-- ── 저장 대상 폴더 (프로젝트 / 고객사) ── -->
                    <div class="modal-form-group" style="background:var(--toss-card-hover, #f8fafc); border:1px solid var(--toss-border, #e2e8f0); border-radius:10px; padding:14px; margin-bottom:16px;">
                        <label class="modal-form-label" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                            <span style="font-size:13.5px;font-weight:700;color:var(--toss-text-main);">저장 대상 폴더 (프로젝트 / 고객사) *</span>
                            <span class="text-xs text-sub">${escapeHtml(AppState.cachedData.nagiosPaths?.monitor_dir || '')}/ 하위 디렉터리</span>
                        </label>
                        <div style="display:flex;gap:10px;align-items:center;">
                            <input type="text" id="newHostFolder" list="monitorDirsDatalist" class="modal-input font-mono" required
                                placeholder="기존 폴더 선택 또는 신규 폴더명 직접 입력 (예: team-a, team-b, new-project)"
                                oninput="onHostFolderInputChange(this.value)">
                            <datalist id="monitorDirsDatalist">
                                ${monitorDirs.map(d => `<option value="${escapeHtml(d.name)}">${d.file_count > 0 ? d.file_count + '대 호스트 운영 중' : (d.is_active ? '설정 디렉터리' : '비활성')}</option>`).join('')}
                            </datalist>
                        </div>
                        <div id="hostFolderStatusNotice" style="font-size:12px;color:var(--toss-text-sub);margin-top:6px;line-height:1.5;">
                            기존 프로젝트/고객사 폴더를 선택하거나, 새로운 폴더명을 입력하면 자동으로 디렉터리가 생성되고 nagios.cfg에 cfg_dir로 안전하게 연동됩니다.
                        </div>
                    </div>

                    <!-- ── OS 선택 ── -->
                    <div class="modal-form-group">
                        <label class="modal-form-label">운영체제 (OS)</label>
                        <div style="display:flex;gap:12px;">
                            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;font-weight:600;">
                                <input type="radio" name="hostOs" value="linux" checked
                                    onchange="onAddHostOsChange('linux')"
                                    style="accent-color:var(--toss-blue);width:16px;height:16px;">
                                Linux / Unix
                            </label>
                            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;font-weight:600;">
                                <input type="radio" name="hostOs" value="windows"
                                    onchange="onAddHostOsChange('windows')"
                                    style="accent-color:var(--toss-blue);width:16px;height:16px;">
                                Windows
                            </label>
                        </div>
                    </div>

                    <!-- ── Alive 체크 커맨드 ── -->
                    <div class="modal-form-group">
                        <label class="modal-form-label">
                            호스트 Alive 체크 커맨드
                            <span style="font-size:11px;color:var(--toss-text-sub);font-weight:400;">
                                — $HOSTADDRESS$ 변수는 위 IP로 자동 치환
                            </span>
                        </label>
                        <input type="text" id="newHostCheckCmd" class="modal-input font-mono"
                            placeholder="Linux: check-22  또는  Windows: check-3389"
                            value="check-22">
                        <div style="font-size:11.5px;color:var(--toss-text-sub);margin-top:4px;">
                            Linux: <code>check_ssh</code> (22포트) 권장.
                            Windows RDP: <code>check_tcp!3389</code>.
                            비워두면 템플릿 기본값 사용.
                        </div>
                    </div>

                    <!-- ── Linux 전용: NRPE 포트 ── -->
                    <div id="nrpeSection">
                        <div class="modal-form-group">
                            <label class="modal-form-label">NRPE 포트</label>
                            <div style="display:flex;align-items:center;gap:12px;">
                                <input type="number" id="nrpePort" class="modal-input font-mono"
                                    value="60001" min="1" max="65535" style="max-width:160px;"
                                    oninput="rebuildServiceRows()">
                                <span style="font-size:12px;color:var(--toss-text-sub);">
                                    환경에 따라 60001, 60002, 5666 등 다를 수 있습니다.
                                    변경 시 서비스 커맨드가 자동으로 갱신됩니다.
                                </span>
                            </div>
                        </div>
                    </div>

                    <!-- ── Windows 전용: NSClient / NRPE ── -->
                    <div id="windowsSection" style="display:none;">
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
                            <div class="modal-form-group">
                                <label class="modal-form-label">NSClient 포트</label>
                                <input type="number" id="nscPort" class="modal-input font-mono"
                                    value="12489" min="1" max="65535"
                                    oninput="rebuildServiceRows()">
                            </div>
                            <div class="modal-form-group">
                                <label class="modal-form-label">
                                    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                                        <input type="checkbox" id="winUseNrpe" class="custom-checkbox"
                                            onchange="rebuildServiceRows()">
                                        NRPE도 사용 (추가 포트)
                                    </label>
                                </label>
                                <input type="number" id="winNrpePort" class="modal-input font-mono"
                                    value="5666" min="1" max="65535" disabled
                                    oninput="rebuildServiceRows()" style="margin-top:6px;">
                            </div>
                        </div>
                    </div>

                    <!-- ── 호스트 템플릿 ── -->
                    <div class="modal-form-group">
                        <label class="modal-form-label">호스트 템플릿 (Template, 총 ${templates.length}개)</label>
                        <select id="newHostTemplate" class="modal-input" onchange="updateNewHostIntervalHints()">
                            ${templates.map(t => `<option value="${escapeHtml(t)}" ${t === defaultTemplate ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                        </select>
                    </div>

                    <div class="modal-form-group">
                        <label class="modal-form-label" for="newHostCheckInterval">정상 점검 주기 (분)</label>
                        <input type="number" id="newHostCheckInterval" class="modal-input" min="0.01" step="any" aria-describedby="newHostCheckIntervalHint">
                        <small class="text-sub" id="newHostCheckIntervalHint"></small>
                    </div>
                    <div class="modal-form-group">
                        <label class="modal-form-label" for="newHostRetryInterval">실패 후 재검사 주기 (분)</label>
                        <input type="number" id="newHostRetryInterval" class="modal-input" min="0.01" step="any" aria-describedby="newHostRetryIntervalHint">
                        <small class="text-sub" id="newHostRetryIntervalHint"></small>
                    </div>

                    <!-- ── 호스트그룹 ── -->
                    <div class="modal-form-group">
                        <label class="modal-form-label">소속 호스트그룹</label>
                        <div style="max-height:140px;overflow-y:auto;border:1px solid var(--toss-border);border-radius:var(--radius-md);padding:10px;background:var(--toss-card, #fff);">
                            ${hostgroups.map(g => `
                                <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;padding:3px 0;cursor:pointer;">
                                    <input type="checkbox" name="selected_hostgroups" value="${escapeHtml(g.hostgroup_name)}" class="custom-checkbox">
                                    <span class="font-bold">${escapeHtml(g.hostgroup_name)}</span>
                                    <span class="text-sub">(${escapeHtml(g.alias || '')})</span>
                                </label>
                            `).join('')}
                        </div>
                    </div>

                    <!-- ── 모니터링 서비스 빌더 ── -->
                    <div class="modal-form-group">
                        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                            <label class="modal-form-label" style="margin:0;">모니터링 서비스 정의</label>
                            <button type="button" class="btn btn-secondary btn-sm" onclick="addServiceRow()">+ 행 추가</button>
                        </div>
                        <div style="font-size:11.5px;color:var(--toss-text-sub);margin-bottom:8px;line-height:1.6;">
                            커맨드 문법: <code>check_nrpe_[포트]!플러그인명</code> &nbsp;|&nbsp;
                            인자: <code>!ARG1!ARG2</code> &nbsp;|&nbsp;
                            예: <code>check_nrpe_60001!check_driveD!D</code>
                        </div>
                        <div id="serviceRowsTable" style="border:1px solid var(--toss-border);border-radius:var(--radius-md);overflow:hidden;">
                            <div style="display:grid;grid-template-columns:28px 1fr 2fr 36px;gap:0;background:var(--toss-bg-sub);padding:7px 10px;font-size:12px;font-weight:600;color:var(--toss-text-sub);border-bottom:1px solid var(--toss-border);">
                                <div></div>
                                <div>서비스 이름 (description)</div>
                                <div>check_command</div>
                                <div></div>
                            </div>
                            <div id="serviceRowsBody"></div>
                        </div>
                    </div>

                    <div class="modal-actions" style="margin-top:24px;">
                        <button type="submit" id="addHostSubmitBtn" class="btn btn-primary" style="padding:10px 24px;">
                            호스트 생성 및 반영
                        </button>
                    </div>
                </form>
            </div>
        </div>
    `;

    updateNewHostIntervalHints();

    // initial render of service rows
    loadQuickEditHostOptions(content.querySelector('#allHostsDatalist'));
    renderServiceRowsTable();

    // winNrpePort enable/disable wired via rebuildServiceRows -> but checkbox fires onchange
    document.getElementById('winUseNrpe')?.addEventListener('change', function() {
        document.getElementById('winNrpePort').disabled = !this.checked;
    });
}

function updateNewHostIntervalHints() {
    const template = document.getElementById('newHostTemplate');
    if (!template) return;
    const intervals = AppState.cachedData.templates?.host_intervals?.[template.value] || {};
    for (const [id, key] of [['newHostCheckInterval', 'check_interval'], ['newHostRetryInterval', 'retry_interval']]) {
        const input = document.getElementById(id);
        const value = intervals[key];
        input.placeholder = value === undefined ? '템플릿에서 상속' : value + '분';
        document.getElementById(id + 'Hint').textContent = value === undefined
            ? '비워두면 템플릿에서 상속합니다. 설정 파일에서 상속값을 확인할 수 없습니다.'
            : `비워두면 템플릿 기본값 ${value}분을 상속합니다.`;
    }
}

function onAddHostOsChange(os) {
    const nrpeSection    = document.getElementById('nrpeSection');
    const windowsSection = document.getElementById('windowsSection');
    const checkCmd       = document.getElementById('newHostCheckCmd');
    const tplSelect      = document.getElementById('newHostTemplate');

    if (os === 'linux') {
        if (nrpeSection) nrpeSection.style.display    = '';
        if (windowsSection) windowsSection.style.display = 'none';
        if (checkCmd) checkCmd.value               = 'check-22';
        if (tplSelect) {
            const linTpl = Array.from(tplSelect.options).find(o => o.value === 'check-host-22' || o.value === 'check-host' || o.value === 'check-host-alive');
            if (linTpl) tplSelect.value = linTpl.value;
        }
    } else {
        if (nrpeSection) nrpeSection.style.display    = 'none';
        if (windowsSection) windowsSection.style.display = '';
        if (checkCmd) checkCmd.value               = 'check-3389';
        if (tplSelect) {
            const winTpl = Array.from(tplSelect.options).find(o => o.value === 'check-host-3389' || o.value === 'windows-server');
            if (winTpl) tplSelect.value = winTpl.value;
        }
    }
    rebuildServiceRows();
    updateNewHostIntervalHints();
}

function rebuildServiceRows() {
    const os = document.querySelector('input[name="hostOs"]:checked')?.value || 'linux';

    if (os === 'linux') {
        const port = parseInt(document.getElementById('nrpePort')?.value || 60001, 10);
        _addHostServiceRows = HOST_SERVICE_PRESETS.linux(port).map((r, i) => ({ ...r, id: i }));
    } else {
        const nscPort  = parseInt(document.getElementById('nscPort')?.value  || 12489, 10);
        const useNrpe  = document.getElementById('winUseNrpe')?.checked || false;
        const nrpePort = parseInt(document.getElementById('winNrpePort')?.value || 5666, 10);
        _addHostServiceRows = HOST_SERVICE_PRESETS.windows(nscPort, useNrpe, nrpePort)
            .map((r, i) => ({ ...r, id: i }));
    }
    renderServiceRowsTable();
}

function renderServiceRowsTable() {
    const body = document.getElementById('serviceRowsBody');
    if (!body) return;

    if (_addHostServiceRows.length === 0) {
        body.innerHTML = `<div style="padding:14px 12px;text-align:center;color:var(--toss-text-sub);font-size:13px;">
            서비스가 없습니다. 위 "행 추가"를 눌러 추가하세요.
        </div>`;
        return;
    }

    body.innerHTML = _addHostServiceRows.map((row, idx) => `
        <div style="display:grid;grid-template-columns:28px 1fr 2fr 36px;align-items:center;gap:0;
            border-bottom:1px solid var(--toss-border);background:${row.enabled ? 'var(--toss-card)' : 'var(--toss-card-hover)'};"
            data-row-idx="${idx}">
            <div style="padding:6px 0 6px 10px;">
                <input type="checkbox" class="custom-checkbox svc-row-enable" data-idx="${idx}"
                    ${row.enabled ? 'checked' : ''}
                    onchange="_addHostServiceRows[${idx}].enabled=this.checked;renderServiceRowsTable();">
            </div>
            <div style="padding:4px 6px;">
                <input type="text" class="modal-input font-mono" style="font-size:12px;padding:5px 8px;"
                    value="${escapeHtml(row.desc)}"
                    ${row.enabled ? '' : 'disabled'}
                    oninput="_addHostServiceRows[${idx}].desc=this.value;">
            </div>
            <div style="padding:4px 6px;">
                <input type="text" class="modal-input font-mono" style="font-size:12px;padding:5px 8px;"
                    value="${escapeHtml(row.cmd)}"
                    ${row.enabled ? '' : 'disabled'}
                    oninput="_addHostServiceRows[${idx}].cmd=this.value;">
            </div>
            <div style="padding:4px 4px 4px 0;text-align:center;">
                <button type="button" onclick="removeServiceRow(${idx})"
                    style="border:none;background:none;cursor:pointer;color:var(--status-crit, #e53e3e);font-size:16px;line-height:1;"
                    title="행 삭제">×</button>
            </div>
        </div>
    `).join('');
}

function addServiceRow() {
    const newId = (_addHostServiceRows.at(-1)?.id ?? -1) + 1;
    _addHostServiceRows.push({ id: newId, desc: '', cmd: '', enabled: true });
    renderServiceRowsTable();
    // focus last description input
    const inputs = document.querySelectorAll('#serviceRowsBody input[type="text"]');
    if (inputs.length) inputs[inputs.length - 2]?.focus();
}

function removeServiceRow(idx) {
    _addHostServiceRows.splice(idx, 1);
    renderServiceRowsTable();
}

function onHostFolderInputChange(val) {
    val = (val || '').trim();
    const noticeEl = document.getElementById('hostFolderStatusNotice');
    if (!noticeEl) return;
    if (!val) {
        noticeEl.innerHTML = '<span class="text-sub">호스트 설정을 저장할 하위 폴더를 선택하거나 입력하세요.</span>';
        return;
    }
    const dirs = AppState.cachedData.monitorDirs || [];
    const match = dirs.find(d => d.name.toLowerCase() === val.toLowerCase());
    if (match) {
        noticeEl.innerHTML = `<span style="color:var(--status-ok, #16a34a); font-weight:600;">✓ 기존 모니터링 폴더 (${escapeHtml(match.path || match.name)}/)</span>에 호스트 설정 파일이 생성됩니다. (${match.file_count}대 호스트 운영 중)`;
    } else {
        noticeEl.innerHTML = `<span style="color:var(--toss-blue); font-weight:600;">+ 신규 프로젝트/고객사 폴더 (${escapeHtml(AppState.cachedData.nagiosPaths?.monitor_dir || '')}/${escapeHtml(val)}/)</span>가 자동 생성되고, nagios.cfg에 cfg_dir로 자동 등록 및 연동됩니다.`;
    }
}

async function submitAddHostForm(e) {
    e.preventDefault();
    const btn = document.getElementById('addHostSubmitBtn');
    btn.disabled = true;
    btn.textContent = '호스트 생성 및 검증 중...';

    const hostName    = document.getElementById('newHostName').value.trim();
    const alias       = document.getElementById('newHostAlias').value.trim() || hostName;
    const address     = document.getElementById('newHostAddr').value.trim();
    const folder      = document.getElementById('newHostFolder').value.trim();
    const template    = document.getElementById('newHostTemplate').value;
    const checkCmd    = document.getElementById('newHostCheckCmd').value.trim();

    if (!folder) {
        showToast('입력 오류', '저장 대상 폴더(프로젝트/고객사)를 선택하거나 입력해주세요.', 'error');
        btn.disabled = false;
        btn.textContent = '호스트 생성 및 반영';
        return;
    }

    const selectedHgs = [];
    document.querySelectorAll('input[name="selected_hostgroups"]:checked').forEach(cb => {
        selectedHgs.push(cb.value);
    });

    const services = _addHostServiceRows
        .filter(r => r.enabled && r.desc.trim() && r.cmd.trim())
        .map(r => ({ service_description: r.desc.trim(), check_command: r.cmd.trim() }));

    try {
        const res = await fetch('api.php?action=save_host', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                host_name:     hostName,
                alias:         alias,
                address:       address,
                folder:        folder,
                use:           template,
                check_command: checkCmd || null,
                check_interval: document.getElementById('newHostCheckInterval').value,
                retry_interval: document.getElementById('newHostRetryInterval').value,
                hostgroups:    selectedHgs,
                services:      services
            })
        });
        const json = await res.json();
        if (json.success) {
            showToast('호스트 생성 완료', json.message, 'success');
            await loadTemplatesAndHostsCache();
            switchTab('hostgroups');
        } else {
            showToast('호스트 생성 실패', json.message, 'error');
        }
    } catch (err) {
        showToast('통신 오류', err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '호스트 생성 및 반영';
    }
}

/* =========================================================================
 * GLOBAL CONTROLS & AUDIT LOGS (Requirement 4 & 7)
 * ========================================================================= */

function setAutoRefreshFromConfig(seconds, button) {
    AppState.autoRefreshInterval = seconds;
    resetRefreshTimer();
    button.parentElement.querySelector('.active')?.classList.remove('active');
    button.classList.add('active');
}

async function refreshNagiosPaths() {
    const response = await fetch('api.php?action=get_monitor_dirs', { cache: 'no-store' });
    const data = await response.json();
    if (!data.success) throw new Error('Nagios 설정 경로를 불러오지 못했습니다.');
    AppState.cachedData.monitorDirs = data.dirs;
    if (data.paths) AppState.cachedData.nagiosPaths = data.paths;
}

async function submitNagiosPaths(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    const result = form.querySelector('[role="status"]');
    button.disabled = true;
    result.textContent = '저장 중…';
    try {
        const response = await fetch('api.php?action=save_nagios_paths', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.fromEntries(new FormData(form)))
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.message || '경로를 저장할 수 없습니다.');
        AppState.cachedData.nagiosPaths = data.paths;
        for (const [name, value] of Object.entries(data.paths)) form.elements.namedItem(name).value = value;
        result.textContent = data.message;
    } catch (error) {
        result.textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

async function renderGlobalSettingsPanel() {
    const content = document.getElementById('configSubTabContent');
    content.innerHTML = '<div class="toss-card p-6 text-center text-muted">전역 설정 불러오는 중...</div>';

    try {
        await refreshNagiosPaths();
        if (configTab !== 'settings' || !content.isConnected) return;
        const autoRefSec = AppState.autoRefreshInterval;

        content.innerHTML = `
            <form class="toss-card mb-4" onsubmit="submitNagiosPaths(event)">
                <div class="toss-card-header">
                    <div class="toss-card-title">Nagios 설정 경로</div>
                </div>
                <div class="toss-card-body">
                    <div class="modal-form-group">
                        <label class="modal-form-label" for="globalMonitorDir">호스트 설정 기본 폴더</label>
                        <input class="modal-input font-mono" id="globalMonitorDir" name="monitor_dir" required
                            value="${escapeHtml(AppState.cachedData.nagiosPaths?.monitor_dir || '')}">
                    </div>
                    <div class="modal-form-group">
                        <label class="modal-form-label" for="globalHostgroupFile">새 호스트그룹 정의 파일</label>
                        <input class="modal-input font-mono" id="globalHostgroupFile" name="hostgroup_file" required
                            value="${escapeHtml(AppState.cachedData.nagiosPaths?.hostgroup_file || '')}">
                    </div>
                    <p class="text-sub text-xs">Nagios 설정 폴더 아래의 절대 경로를 입력하세요. 호스트그룹 파일은 nagios.cfg에 등록되어 있어야 합니다. 기존 설정을 편집하면 원래 파일에 저장합니다.</p>
                    <button type="submit" class="btn btn-primary btn-sm">경로 저장</button>
                    <span class="text-sub text-xs" role="status"></span>
                </div>
            </form>

            <!-- 자동 갱신 설정 -->
            <div class="toss-card mb-4">
                <div class="toss-card-header">
                    <div class="toss-card-title"><span>자동 갱신 주기</span></div>
                    <span id="autoRefreshCountdown" class="pill pill-pending" style="font-size: 11px;">${autoRefSec > 0 ? autoRefSec + "초" : "일시 정지"}</span>
                </div>
                <div class="toss-card-body">
                    <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
                        <div class="segmented-control">
                            <button class="segment-btn ${autoRefSec === 15 ? "active" : ""}" onclick="setAutoRefreshFromConfig(15, this)">15초</button>
                            <button class="segment-btn ${autoRefSec === 30 ? "active" : ""}" onclick="setAutoRefreshFromConfig(30, this)">30초</button>
                            <button class="segment-btn ${autoRefSec === 60 ? "active" : ""}" onclick="setAutoRefreshFromConfig(60, this)">60초</button>
                            <button class="segment-btn ${autoRefSec === 120 ? "active" : ""}" onclick="setAutoRefreshFromConfig(120, this)">2분</button>
                            <button class="segment-btn ${autoRefSec === 300 ? "active" : ""}" onclick="setAutoRefreshFromConfig(300, this)">5분</button>
                            <button class="segment-btn ${autoRefSec === 0 ? "active" : ""}" onclick="setAutoRefreshFromConfig(0, this)">일시 정지</button>
                        </div>
                        <span class="text-sub" style="font-size: 12px;">현재 주기로 데이터를 자동으로 갱신합니다. 선택사항을 클릭하면 즉시 적용됩니다.</span>
                    </div>
                </div>
            </div>
        `;
    } catch (error) {
        if (configTab !== 'settings' || !content.isConnected) return;
        content.innerHTML = '<div class="toss-card p-6 text-center text-muted" role="alert">전역 설정을 불러오지 못했습니다.</div>';
    }
}

async function loadNotificationDeliveryStatus(button) {
    const output = button.closest('section').querySelector('[data-delivery-status]');
    button.disabled = true;
    try {
        const response = await fetch('api.php?action=notification_delivery_status', {cache: 'no-store'});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error();
        const now = Date.now() / 1000;
        const age = seconds => {
            const minutes = Math.max(0, Math.floor(seconds / 60));
            return minutes < 1 ? '1분 미만' : minutes < 60 ? minutes + '분' : Math.floor(minutes / 60) + '시간 ' + minutes % 60 + '분';
        };
        const reasons = {sendmail_failed: 'Sendmail 인계 실패', telegram_config: '봇 또는 채팅방 설정 오류',
            telegram_unavailable: '텔레그램 API 연결 또는 응답 오류', telegram_401: '봇 토큰 인증 실패',
            telegram_403: '채팅방 전송 권한 오류', telegram_429: '텔레그램 발송 제한'};
        output.innerHTML = [['email', '메일'], ['telegram', '텔레그램']].map(([key, label]) => {
            const row = result.channels[key];
            if (!row) return '<div><strong>' + label + '</strong> <span class="pill pill-pending">상태 기록 없음</span></div>';
            const stale = now - row.updated_at > 120;
            const stuck = row.pending > 0 && row.oldest_at && now - row.oldest_at > 60;
            const state = stale ? ['업데이트 지연', 'pending'] : row.failure ? ['발송 실패', 'crit']
                : stuck ? ['대기열 지연', 'warn'] : row.last_success_at ? ['정상', 'ok'] : ['발송 이력 없음', 'pending'];
            const reason = row.failure ? reasons[row.failure] || '텔레그램 API 오류 ' + row.failure.replace('telegram_', '') : '';
            const stamp = time => time ? formatUnixTime(time) : '—';
            return '<div><strong>' + label + '</strong> <span class="pill pill-' + state[1] + '">' + state[0] + '</span>'
                + '<div class="text-sub">대기 ' + (row.pending ?? '—') + '건'
                + (row.oldest_at ? ' · 최장 대기 ' + age(now - row.oldest_at) : '')
                + (row.recipient_filter ? ' · 수신자 필터 적용 중' : '') + '</div>'
                + '<div class="text-sub">마지막 ' + (key === 'email' ? 'Sendmail 인계' : 'API 접수') + ' ' + stamp(row.last_success_at) + '</div>'
                + (reason ? '<div class="text-sub">' + escapeHtml(reason) + ' · ' + stamp(row.last_failure_at) + '</div>' : '')
                + '</div>';
        }).join('');
    } catch {
        output.textContent = '발송 상태를 불러오지 못했습니다.';
    } finally {
        button.disabled = false;
    }
}

async function renderGlobalControlsPanel() {
    const content = document.getElementById('configSubTabContent');
    content.innerHTML = '<div class="toss-card p-6 text-center text-muted">데몬 상태 불러오는 중...</div>';

    try {
        const res = await fetch('api.php?action=status');
        const json = await res.json();
        if (configTab !== 'global' || !content.isConnected) return;
        const prog = json.programstatus || {};
        AppState.cachedData.programStatus = prog;

        const notifOn = (prog.enable_notifications == '1');
        const svcChecksOn = (prog.active_service_checks_enabled == '1');
        const hostChecksOn = (prog.active_host_checks_enabled == '1');
        const flapOn = (prog.enable_flap_detection == '1');
        const eventHandlersOn = (prog.enable_event_handlers == '1');
        const hostgroups = AppState.cachedData.hostgroupsConfig || [];

        content.innerHTML = `
            <section class="toss-card mb-4">
                <div class="toss-card-header">
                    <h2 class="toss-card-title">알림 발송 상태</h2>
                    <button type="button" class="btn btn-secondary btn-sm" data-refresh-delivery onclick="loadNotificationDeliveryStatus(this)">발송 상태 새로고침</button>
                </div>
                <div class="toss-card-body delivery-status-grid" data-delivery-status aria-live="polite">발송 상태 불러오는 중…</div>
            </section>
            <!-- 전역 알람 발송 제어 -->
            <div class="toss-card mb-4">
                <div class="toss-card-header">
                    <div class="toss-card-title">
                        <span>전역 알람 발송 제어 (System Notifications)</span>
                    </div>
                    <span class="pill ${notifOn ? 'pill-ok' : 'pill-crit'}">
                        ${notifOn ? '알람 발송 중 (ACTIVE)' : '전체 알람 중지됨 (DISABLED)'}
                    </span>
                </div>
                <div class="toss-card-body">
                    <p class="text-sub mb-4" style="line-height: 1.6;">
                        Nagios 코어 전체의 알람(이메일, SMS, 메신저 등) 발송 프로세스를 일괄 제어합니다.<br>
                        전체 시스템 점검 또는 IDC 작업 시 불필요한 알람 폭주를 방지할 수 있습니다.
                    </p>
                    <div style="display: flex; gap: 12px; flex-wrap: wrap;">
                        <button class="btn btn-danger" onclick="triggerGlobalAction('disable_notifications', '전체 알람을 비활성화하시겠습니까?')" ${!notifOn ? 'disabled' : ''}>
                            전체 알람 끄기 (DISABLE_NOTIFICATIONS)
                        </button>
                        <button class="btn btn-primary" onclick="triggerGlobalAction('enable_notifications', '전체 알람을 다시 활성화하시겠습니까?')" ${notifOn ? 'disabled' : ''}>
                            전체 알람 켜기 (ENABLE_NOTIFICATIONS)
                        </button>
                    </div>
                </div>
            </div>

            <!-- 액티브 체크 프로세스 제어 -->
            <div class="toss-card mb-4">
                <div class="toss-card-header">
                    <div class="toss-card-title">
                        <span>액티브 모니터링 체크 프로세스 제어</span>
                    </div>
                </div>
                <div class="toss-card-body">
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
                        <div style="border: 1px solid var(--toss-border); border-radius: 12px; padding: 16px; background: var(--toss-card, #fff);">
                            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                                <strong style="font-size: 14px;">서비스 액티브 체크</strong>
                                <span class="pill ${svcChecksOn ? 'pill-ok' : 'pill-warn'}">${svcChecksOn ? '실행 중' : '중지됨'}</span>
                            </div>
                            <p class="text-sub" style="font-size: 12px; margin-bottom: 14px;">전체 5,600+ 서비스의 주기적 점검 프로세스를 시작하거나 중단합니다.</p>
                            <div style="display: flex; gap: 8px;">
                                <button class="btn btn-secondary btn-sm" onclick="triggerGlobalAction('stop_checks', '전체 서비스/호스트 체크를 일시 중지하시겠습니까?')" ${!svcChecksOn ? 'disabled' : ''}>체크 중지</button>
                                <button class="btn btn-primary btn-sm" onclick="triggerGlobalAction('start_checks', '전체 서비스/호스트 체크를 시작하시겠습니까?')" ${svcChecksOn ? 'disabled' : ''}>체크 시작</button>
                            </div>
                        </div>

                        <div style="border: 1px solid var(--toss-border); border-radius: 12px; padding: 16px; background: var(--toss-card, #fff);">
                            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                                <strong style="font-size: 14px;">플랩 감지 (Flap Detection)</strong>
                                <span class="pill ${flapOn ? 'pill-ok' : 'pill-pending'}">${flapOn ? '사용 중' : '미사용'}</span>
                            </div>
                            <p class="text-sub" style="font-size: 12px; margin-bottom: 14px;">상태가 빈번히 바뀌는 플래핑 호스트에 대한 과도한 알람 발생을 억제합니다.</p>
                            <div style="display: flex; gap: 8px;">
                                <button class="btn btn-secondary btn-sm" onclick="triggerGlobalAction('disable_flap_detection', '플랩 감지를 비활성화하시겠습니까?')" ${!flapOn ? 'disabled' : ''}>기능 끄기</button>
                                <button class="btn btn-primary btn-sm" onclick="triggerGlobalAction('enable_flap_detection', '플랩 감지를 활성화하시겠습니까?')" ${flapOn ? 'disabled' : ''}>기능 켜기</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>


        `;
        loadNotificationDeliveryStatus(content.querySelector('[data-refresh-delivery]'));
    } catch (e) {
        if (configTab !== 'global' || !content.isConnected) return;
        content.innerHTML = `<div class="toss-card p-6 text-center text-red-600">오류: ${e.message}</div>`;
    }
}

async function triggerGlobalAction(action, confirmMsg) {
    if (!confirm(confirmMsg)) return;

    try {
        const res = await fetch('api.php?action=global_action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ global_action: action })
        });
        const json = await res.json();
        if (json.success) {
            showToast('전역 명령 실행 완료', json.message, 'success');
            setTimeout(() => {
                if (configTab === 'global' && AppState.currentTab === 'config') renderGlobalControlsPanel();
            }, 500);
            loadTacticalSummary();
        } else {
            showToast('명령 실행 실패', json.message, 'error');
        }
    } catch (e) {
        showToast('통신 오류', e.message, 'error');
    }
}

async function submitHostgroupGlobalDowntime(e) {
    e.preventDefault();
    const hg = document.getElementById('globalDowntimeHg').value;
    const duration = parseInt(document.getElementById('globalDowntimeDuration').value, 10);
    const comment = document.getElementById('globalDowntimeComment').value.trim();

    if (!hg) {
        alert('호스트그룹을 선택해주세요.');
        return;
    }

    if (!confirm(`호스트그룹 '${hg}'의 모든 호스트 및 소속 서비스에 대해 다운타임을 일괄 예약하시겠습니까?`)) {
        return;
    }

    try {
        const res = await fetch('api.php?action=global_action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                global_action: 'schedule_hostgroup_downtime',
                params: {
                    hostgroup: hg,
                    duration_seconds: duration,
                    comment: comment
                }
            })
        });
        const json = await res.json();
        if (json.success) {
            showToast('다운타임 일괄 예약 완료', json.message, 'success');
            switchTab('downtimes');
        } else {
            showToast('예약 실패', json.message, 'error');
        }
    } catch (err) {
        showToast('오류', err.message, 'error');
    }
}

/* --- Audit Logs & Rollback (Requirement 7) --- */

let auditPage = 1;
let auditSearch = '';

async function renderAuditLogsPanel() {
    const content = document.getElementById('configSubTabContent');
    content.innerHTML = `
        <div class="filter-bar config-list-toolbar">
            <button class="btn btn-secondary btn-sm" onclick="renderAuditLogsPanel()">새로고침</button>
            <div class="config-toolbar-search">
                <div class="search-input-wrap">
                    <span class="search-icon">
                        <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </span>
                    <input type="text" id="auditSearchInput" class="search-input" placeholder="작업자, 작업 유형, 대상 검색..."
                        value="${escapeHtml(auditSearch)}"
                        onkeydown="if(event.key==='Enter') applyAuditSearch()">
                </div>
                <button class="btn btn-primary btn-sm" onclick="applyAuditSearch()">검색</button>
            </div>
        </div>

        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>작업 감사 로그 및 원복(Rollback)</span>
                </div>
                <span id="auditTotalCount" class="text-sub font-semibold" style="font-size: 13px;"></span>
            </div>
            <div class="toss-table-wrap">
                <table class="toss-table">
                    <thead>
                        <tr>
                            <th style="width: 160px;">일시</th>
                            <th style="width: 100px;">작업자</th>
                            <th>작업 내용</th>
                            <th>대상 요약</th>
                            <th>사유 / 옵션</th>
                            <th>상태</th>
                            <th style="width: 110px;">관리</th>
                        </tr>
                    </thead>
                    <tbody id="auditTableBody">
                        <tr><td colspan="7" class="text-center p-8 text-muted">감사 로그 로딩 중...</td></tr>
                    </tbody>
                </table>
            </div>
            <div class="toss-card-body" id="auditPagination"></div>
        </div>
    `;

    loadAuditLogsData();
}

async function loadAuditLogsData() {
    const tbody = document.getElementById('auditTableBody');
    const totalEl = document.getElementById('auditTotalCount');

    try {
        const query = new URLSearchParams({
            action: 'get_audit_logs',
            page: auditPage,
            limit: 20,
            search: auditSearch
        });
        const res = await fetch(`api.php?${query.toString()}`);
        const json = await res.json();
        if (!json.success) return;

        if (totalEl) totalEl.textContent = `총 ${json.total.toLocaleString()}건의 작업 기록`;

        if (!json.items || json.items.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" class="text-center p-8 text-muted">기록된 감사 로그가 없습니다.</td></tr>`;
            return;
        }

        tbody.innerHTML = json.items.map(log => {
            const isReverted = (log.status === 'reverted');
            const targetNames = (log.targets || []).map(target => {
                const subject = [target.host_name, target.service_description].filter(Boolean).join(' / ');
                if (target.downtime_id != null) return `${subject || '대상 확인 불가'} · 다운타임 #${target.downtime_id}`;
                if (target.comment_id != null) return `${subject || '대상 확인 불가'} · 메모 #${target.comment_id}`;
                return target.name || subject;
            }).filter(Boolean);
            const targetDisplay = targetNames.length > 3
                ? `<details><summary>${escapeHtml(targetNames.slice(0, 3).join(', '))} 외 ${targetNames.length - 3}건</summary>
                    <ul style="max-height:240px;overflow:auto;padding-inline-start:16px;">${targetNames.map(name => `<li>${escapeHtml(name)}</li>`).join('')}</ul></details>`
                : escapeHtml(targetNames.join(', ') || '전역 작업');
            const paramDetails = log.params?.comment ||
                (log.params?.check_period ? `점검:${log.params.check_period}, 알림:${log.params.notification_period}` : '') ||
                (log.params?.duration_min ? `${log.params.duration_min}분 다운타임` : '') ||
                (log.params?.command_line ? `${log.params.command_line.slice(0, 35)}...` : '') || '-';

            return `
                <tr>
                    <td class="font-mono text-xs text-sub">${log.datetime}</td>
                    <td class="font-bold">${escapeHtml(log.user || '-')}</td>
                    <td>
                        <span class="font-semibold text-blue-600">${escapeHtml(log.action_label || log.action_type)}</span>
                    </td>
                    <td class="font-mono text-xs" style="max-width: 300px; overflow-wrap:anywhere;">
                        ${targetDisplay}
                    </td>
                    <td class="text-xs truncate font-mono" style="max-width: 220px;" title="${escapeHtml(paramDetails)}">
                        ${escapeHtml(paramDetails)}
                    </td>
                    <td>
                        ${isReverted
                            ? `<span class="pill pill-pending" style="font-size: 11px;">원복됨 (${(function(r){
                                if (!r) return '';
                                if (typeof r === 'number') {
                                    const d = new Date(r * 1000);
                                    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
                                }
                                return String(r).slice(11, 16);
                            })(log.reverted_at)})</span>`
                            : `<span class="pill pill-ok" style="font-size: 11px;">적용 완료</span>`}
                    </td>
                    <td>
                        ${log.can_rollback && !isReverted
                            ? `<button class="btn btn-secondary btn-sm" onclick="rollbackAuditItem('${log.id}', '${escapeHtml(log.action_label || log.action_type)}')">원복 실행</button>`
                            : `<span class="text-sub font-mono text-xs">-</span>`}
                    </td>
                </tr>
            `;
        }).join('');

        renderPagination('auditPagination', json.page, json.total_pages, (p) => {
            auditPage = p;
            loadAuditLogsData();
        });
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-red-600">감사 로그 로딩 실패: ${e.message}</td></tr>`;
    }
}

function applyAuditSearch() {
    const input = document.getElementById('auditSearchInput');
    auditSearch = (input ? input.value : '').trim();
    auditPage = 1;
    loadAuditLogsData();
}

async function rollbackAuditItem(auditId, actionLabel) {
    if (!confirm(`'${actionLabel}' 작업을 이전 상태로 원복하시겠습니까?`)) {
        return;
    }

    try {
        const res = await fetch('api.php?action=rollback_audit_action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audit_id: auditId })
        });
        const json = await res.json();
        if (json.success) {
            showToast('원복 완료', json.message, 'success');
            loadAuditLogsData();
            loadTacticalSummary();
            if (AppState.currentView === 'downtimes') {
                loadDowntimesView();
            } else if (AppState.currentView === 'hosts') {
                loadHostsData();
            } else if (AppState.currentView === 'services') {
                loadServicesData();
            }
        } else {
            showToast('원복 실패', json.message, 'error');
        }
    } catch (e) {
        showToast('통신 오류', e.message, 'error');
    }
}

function renderVerifyReloadPanel() {
    const content = document.getElementById('configSubTabContent');
    content.innerHTML = `
        <div class="toss-card">
            <div class="toss-card-header">
                <div class="toss-card-title">
                    <span>Nagios 설정 사전 검증 및 서비스 리로드</span>
                </div>
            </div>
            <div class="toss-card-body">
                <p class="text-sub mb-4">
                    웹에서 추가/수정한 모든 설정은 사전 검증(Pre-flight Check)을 거쳐 오류 발생 시 자동 롤백됩니다.<br>
                    수동으로 전체 설정 정합성을 검사하거나 서비스를 갱신하려면 아래 버튼을 실행하세요.
                </p>
                <div style="display: flex; gap: 16px; margin-top: 20px; margin-bottom: 24px; flex-wrap: wrap;">
                    <button class="btn btn-secondary" style="padding: 10px 24px; font-size: 14px;" onclick="runManualVerify()">
                        사전 검증 (Pre-flight Check) 실행
                    </button>
                    <button class="btn btn-primary" style="padding: 10px 24px; font-size: 14px;" onclick="runManualReload()">
                        Nagios 데몬 리로드 (Reload Service)
                    </button>
                </div>
                <div id="verifyOutputBox" style="display: none; background: #0f172a; color: #f8fafc; border-radius: 12px; padding: 16px; font-family: monospace; font-size: 12px; max-height: 400px; overflow-y: auto;"></div>
            </div>
        </div>
    `;
}

async function runManualVerify() {
    const box = document.getElementById('verifyOutputBox');
    box.style.display = 'block';
    box.textContent = 'Nagios 사전 검증 실행 중 (/usr/sbin/nagios -v /etc/nagios/nagios.cfg)...';

    try {
        const res = await fetch('api.php?action=verify_config', { method: 'POST' });
        const json = await res.json();
        box.textContent = json.output || '결과 없음';
        if (json.valid) {
            showToast('검증 성공', 'Nagios 설정에 이상이 없습니다 (Total Errors: 0).', 'success');
        } else {
            showToast('검증 오류', '설정 파일에 오류가 감지되었습니다.', 'error');
        }
    } catch (e) {
        box.textContent = '오류: ' + e.message;
    }
}

async function runManualReload() {
    if (!confirm('Nagios 서비스를 리로드하시겠습니까?')) return;
    try {
        const res = await fetch('api.php?action=reload_nagios', { method: 'POST' });
        const json = await res.json();
        if (json.success) {
            showToast('리로드 성공', json.message, 'success');
        } else {
            showToast('리로드 실패', json.message, 'error');
        }
    } catch (e) {
        showToast('통신 오류', e.message, 'error');
    }
}
/* =========================================================================
 * SLIDE-IN HOST CONFIGURATION DRAWER
 * ========================================================================= */
let currentDrawerHostData = null;
let currentDrawerSelectedHostgroups = [];

async function openHostConfigDrawer(hostName, serviceDesc = null) {
    let drawer = document.getElementById('hostConfigDrawer');
    if (!drawer) {
        drawer = document.createElement('div');
        drawer.id = 'hostConfigDrawer';
        drawer.className = 'drawer-overlay';
        drawer.onclick = function(e) { if (e.target === this) closeHostConfigDrawer(); };
        document.body.appendChild(drawer);
    }

    // Show loading state in drawer
    drawer.innerHTML = `
        <div class="drawer-panel">
            <div class="drawer-header">
                <div class="drawer-title-area">
                    <div class="drawer-title">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width: 18px; height: 18px;"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                        <span>호스트 설정 편집</span>
                    </div>
                    <div class="drawer-subtitle font-mono">${escapeHtml(hostName)}</div>
                </div>
                <button type="button" class="drawer-close-btn" onclick="closeHostConfigDrawer()" title="닫기">
                    <svg class="svg-icon" viewBox="0 0 24 24" style="width: 20px; height: 20px;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
            <div class="drawer-body" style="display:flex;align-items:center;justify-content:center;color:var(--toss-text-sub);height:200px;">
                설정 데이터 로딩 중...
            </div>
        </div>
    `;
    drawer.style.display = 'flex'; drawer.classList.add('show');

    // Ensure templates and hostgroups cache are loaded
    await loadTemplatesAndHostsCache();

    try {
        const res = await fetch('api.php?action=get_host_config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host_name: hostName })
        });
        const json = await res.json();
        if (!json.success || !json.host) {
            drawer.querySelector('.drawer-body').innerHTML = `
                <div class="text-center text-red-600 p-6">
                    <div class="font-bold">설정을 불러올 수 없습니다.</div>
                    <div class="mt-2 text-sm">${escapeHtml(json.message || '알 수 없는 오류')}</div>
                </div>
            `;
            return;
        }

        currentDrawerHostData = json.host;
        currentDrawerSelectedHostgroups = [...(json.host.hostgroups || [])];
        renderDrawerContent(json.host);
        if (serviceDesc !== null) {
            const index = (json.host.services || []).findIndex(service => service.service_description === serviceDesc);
            if (index >= 0) editDrawerServiceAt(index);
            else showToast('서비스 설정을 찾을 수 없습니다', '이 호스트 파일에 개별 서비스 설정이 없습니다.', 'warning');
        }
    } catch (e) {
        drawer.querySelector('.drawer-body').innerHTML = `
            <div class="text-center text-red-600 p-6">네트워크 오류: ${escapeHtml(e.message)}</div>
        `;
    }
}

function closeHostConfigDrawer() {
    const drawer = document.getElementById('hostConfigDrawer');
    if (drawer) { drawer.classList.remove('show'); drawer.style.display = 'none'; }
    currentDrawerHostData = null;
}

function renderDrawerContent(h) {
    const drawer = document.getElementById('hostConfigDrawer');
    if (!drawer) return;

    const templates = AppState.cachedData.templates?.host_templates || ['check-host-22', 'check-host-3389', 'linux-server', 'windows-server'];
    const currentUse = (h.use || 'linux-server').replace(/;.*$/, '').trim();
    const hostgroups = AppState.cachedData.hostgroupsConfig || [];
    const services = h.services || [];

    drawer.innerHTML = `
        <div class="drawer-panel">
            <div class="drawer-header">
                <div class="drawer-title-area">
                    <div class="drawer-title">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width: 18px; height: 18px;"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                        <span>호스트 설정 편집</span>
                    </div>
                    <div class="drawer-subtitle font-mono">
                        ${escapeHtml(h.host_name)} &middot; <span style="color:var(--toss-blue-text, #0284c7);font-weight:600;">Monitor/${escapeHtml(h.folder || 'viewnagios')}</span>
                    </div>
                </div>
                <button type="button" class="drawer-close-btn" onclick="closeHostConfigDrawer()" title="닫기">
                    <svg class="svg-icon" viewBox="0 0 24 24" style="width: 20px; height: 20px;"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>

            <div class="drawer-body">
                <form id="drawerHostForm" onsubmit="event.preventDefault(); submitHostDrawerEdit();">
                    <!-- 기본 정보 -->
                    <div class="drawer-section">
                        <div class="drawer-section-title">기본 정보</div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                            <div class="modal-form-group">
                                <label class="modal-form-label">호스트 이름 (host_name)</label>
                                <input type="text" id="drawerHostName" class="modal-input font-mono" value="${escapeHtml(h.host_name)}" readonly style="background:var(--toss-bg, #f1f5f9);font-weight:700;">
                            </div>
                            <div class="modal-form-group">
                                <label class="modal-form-label">별칭 (Alias)</label>
                                <input type="text" id="drawerHostAlias" class="modal-input" value="${escapeHtml(h.alias || '')}" required>
                            </div>
                        </div>

                        <div class="modal-form-group" style="margin-top:10px;">
                            <label class="modal-form-label">IP 주소 / 도메인 (Address) *</label>
                            <input type="text" id="drawerHostAddr" class="modal-input font-mono" value="${escapeHtml(h.address || '')}" required>
                        </div>

                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px;">
                            <div class="modal-form-group">
                                <label class="modal-form-label">호스트 템플릿 (use)</label>
                                <select id="drawerHostTemplate" class="modal-input font-mono">
                                    ${templates.map(t => `<option value="${escapeHtml(t)}" ${t === currentUse ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                                </select>
                            </div>
                            <div class="modal-form-group">
                                <label class="modal-form-label">체크 커맨드 (check_command)</label>
                                <input type="text" id="drawerHostCheckCmd" class="modal-input font-mono" value="${escapeHtml(h.check_command || '')}" placeholder="예: check-host-alive">
                            </div>
                        </div>

                        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:10px;">
                            <div class="modal-form-group">
                                <label class="modal-form-label">점검 주기 (분)</label>
                                <input type="number" id="drawerHostCheckIntv" class="modal-input" min="1" value="${escapeHtml(h.check_interval || 1)}">
                            </div>
                            <div class="modal-form-group">
                                <label class="modal-form-label">재시도 주기 (분)</label>
                                <input type="number" id="drawerHostRetryIntv" class="modal-input" min="1" value="${escapeHtml(h.retry_interval || 1)}">
                            </div>
                            <div class="modal-form-group">
                                <label class="modal-form-label">최대 시도 횟수</label>
                                <input type="number" id="drawerHostMaxAttempts" class="modal-input" min="1" value="${escapeHtml(h.max_check_attempts || 3)}">
                            </div>
                        </div>

                        <div class="modal-form-group" style="margin-top:10px;">
                            <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
                                <input type="checkbox" id="drawerHostNotifEnabled" class="custom-checkbox" ${h.notifications_enabled !== '0' && h.notifications_enabled !== 0 ? 'checked' : ''}>
                                <span>장애 알람 발송 활성화 (notifications_enabled)</span>
                            </label>
                        </div>
                    </div>

                    <!-- 소속 호스트그룹 -->
                    <div class="drawer-section" style="margin-top:16px;">
                        <div class="drawer-section-title">
                            <span>소속 호스트그룹</span>
                            <span class="text-xs text-sub">${currentDrawerSelectedHostgroups.length}개 그룹 소속</span>
                        </div>
                        <div id="drawerHostgroupTags" class="drawer-tag-container">
                            <!-- rendered dynamically -->
                        </div>
                        <div style="display:flex;gap:8px;">
                            <input type="text" id="drawerHgPickerInput" list="drawerHgPickerDatalist" class="modal-input font-mono" placeholder="호스트그룹 검색 후 선택하여 추가">
                            <datalist id="drawerHgPickerDatalist">
                                ${hostgroups.map(g => `<option value="${escapeHtml(g.hostgroup_name)}">${escapeHtml(g.alias || '')}</option>`).join('')}
                            </datalist>
                            <button type="button" class="btn btn-secondary btn-sm" onclick="addDrawerHostgroupTagFromInput()" style="white-space:nowrap;padding:0 12px;">추가</button>
                        </div>
                    </div>

                    <!-- 등록된 서비스 목록 -->
                    <div class="drawer-section" style="margin-top:16px;">
                        <div class="drawer-section-title">
                            <span>등록된 서비스 목록 (${services.length}개)</span>
                            <button type="button" class="btn btn-secondary btn-sm" onclick="toggleDrawerAddServiceForm()" style="font-size:11.5px;padding:2px 8px;">+ 서비스 추가</button>
                        </div>

                        <!-- 인라인 서비스 추가 폼 -->
                        <div id="drawerAddServiceBox" style="display:none;background:var(--toss-card, #ffffff);border:1px solid var(--toss-border, #cbd5e1);border-radius:8px;padding:12px;margin-bottom:12px;">
                            <div id="drawerAddServiceTitle" style="font-weight:700;font-size:13px;margin-bottom:8px;color:var(--toss-blue);">새 서비스 추가</div>
                            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                                <input type="text" id="drawerNewSvcDesc" class="modal-input" placeholder="서비스 이름 (예: HTTP Port 80)">
                                <input type="text" id="drawerNewSvcCmd" class="modal-input font-mono" placeholder="체크 명령어 (예: check_http)">
                            </div>
                            <div class="modal-form-group" style="margin-top:8px;">
                                <label class="modal-form-label" for="drawerSvcCheckIntv">서비스 점검 주기 (분)</label>
                                <input type="number" id="drawerSvcCheckIntv" class="modal-input" min="0" step="any" placeholder="비워두면 템플릿 값 사용">
                            </div>
                            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
                                <button type="button" class="btn btn-secondary btn-sm" onclick="resetDrawerServiceForm('${escapeHtml(h.host_name)}')">취소</button>
                                <button type="button" id="drawerSaveSvcBtn" class="btn btn-primary btn-sm" onclick="submitDrawerSaveService('${escapeHtml(h.host_name)}', false)">서비스 등록</button>
                            </div>
                        </div>

                        ${services.length === 0 ? '<div class="text-sub text-center p-4 text-xs">등록된 개별 서비스가 없습니다.</div>' : `
                            <div id="drawerServiceActions" class="drawer-service-actions" hidden>
                                <span id="drawerServiceCount" role="status"></span>
                                <button type="button" class="btn btn-secondary btn-sm" id="drawerEditSelectedService" onclick="editDrawerServiceAt(getDrawerServiceSelection()[0])">설정 편집</button>
                                <button type="button" class="btn btn-danger btn-sm" onclick="deleteDrawerServices()">삭제</button>
                            </div>
                            <table class="drawer-svc-table">
                                <thead>
                                    <tr>
                                        <th><input type="checkbox" class="custom-checkbox" id="drawerSelectAllServices" aria-label="개별 서비스 모두 선택" onchange="selectAllDrawerServices(this.checked)"></th>
                                        <th>서비스 이름</th>
                                        <th>명령어</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${services.map((s, index) => `
                                        <tr class="selectable-row">
                                            <td><input type="checkbox" class="custom-checkbox" data-drawer-service="${index}"
                                                aria-label="${escapeHtml(s.service_description)} 선택" onchange="highlightRow(this); updateDrawerServiceActions()"></td>
                                            <td><button type="button" class="config-name-link font-bold" onclick="editDrawerServiceAt(${index})">${escapeHtml(s.service_description)}</button></td>
                                            <td class="font-mono text-xs" style="color:var(--toss-text-sub);">${escapeHtml(s.check_command)}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        `}
                    </div>
                </form>
            </div>

            <div class="drawer-footer">
                <button type="button" class="btn btn-secondary" onclick="closeHostConfigDrawer()">취소</button>
                <button type="button" id="drawerSaveBtn" class="btn btn-primary" onclick="submitHostDrawerEdit()">변경사항 저장 및 반영</button>
            </div>
        </div>
    `;

    renderDrawerHostgroupsTags();
}

function renderDrawerHostgroupsTags() {
    const container = document.getElementById('drawerHostgroupTags');
    if (!container) return;

    if (currentDrawerSelectedHostgroups.length === 0) {
        container.innerHTML = '<span class="text-sub text-xs">소속된 호스트그룹이 없습니다.</span>';
        return;
    }

    container.innerHTML = currentDrawerSelectedHostgroups.map(name => `
        <span class="drawer-tag">
            <span>${escapeHtml(name)}</span>
            <span class="drawer-tag-remove" onclick="removeDrawerHostgroupTag('${escapeHtml(name)}')">&times;</span>
        </span>
    `).join('');
}

function addDrawerHostgroupTagFromInput() {
    const input = document.getElementById('drawerHgPickerInput');
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;
    if (!currentDrawerSelectedHostgroups.includes(val)) {
        currentDrawerSelectedHostgroups.push(val);
        renderDrawerHostgroupsTags();
    }
    input.value = '';
}

function removeDrawerHostgroupTag(name) {
    currentDrawerSelectedHostgroups = currentDrawerSelectedHostgroups.filter(n => n !== name);
    renderDrawerHostgroupsTags();
}

function toggleDrawerAddServiceForm() {
    const el = document.getElementById('drawerAddServiceBox');
    if (!el) return;
    el.style.display = (el.style.display === 'none') ? 'block' : 'none';
}

async function submitDrawerNewService(hostName) {
    const desc = document.getElementById('drawerNewSvcDesc').value.trim();
    const cmd = document.getElementById('drawerNewSvcCmd').value.trim();
    if (!desc || !cmd) {
        showToast('서비스 이름과 명령어를 모두 입력해주세요.', 'error');
        return;
    }

    showToast(`'${desc}' 서비스 등록 및 검증 중...`, 'info');
    try {
        const res = await fetch('api.php?action=save_service', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                host_name: hostName,
                service_description: desc,
                check_command: cmd,
                use: 'generic-service'
            })
        });
        const json = await res.json();
        if (json.success) {
            showToast(json.message, 'success');
            openHostConfigDrawer(hostName);
            if (AppState.currentTab === 'hosts') loadHostsView();
            else if (AppState.currentTab === 'hostgroups') loadHostgroupsView();
        } else {
            showToast(json.message || '서비스 등록 실패', 'error');
        }
    } catch (e) {
        showToast('네트워크 오류: ' + e.message, 'error');
    }
}

function getDrawerServiceSelection() {
    return Array.from(document.querySelectorAll('[data-drawer-service]:checked'), input => Number(input.dataset.drawerService));
}

function updateDrawerServiceActions() {
    const count = getDrawerServiceSelection().length;
    const total = document.querySelectorAll('[data-drawer-service]').length;
    const selectAll = document.getElementById('drawerSelectAllServices');
    selectAll.checked = count === total;
    selectAll.indeterminate = count > 0 && count < total;
    document.getElementById('drawerServiceActions').hidden = count === 0;
    document.getElementById('drawerServiceCount').textContent = `서비스 ${count}개 선택됨`;
    document.getElementById('drawerEditSelectedService').hidden = count !== 1;
}

function selectAllDrawerServices(checked) {
    document.querySelectorAll('[data-drawer-service]').forEach(input => {
        input.checked = checked;
        highlightRow(input);
    });
    updateDrawerServiceActions();
}

function editDrawerServiceAt(index) {
    const service = currentDrawerHostData?.services?.[index];
    if (service) editServiceInDrawer(currentDrawerHostData.host_name, service.service_description, service.check_command);
}

function deleteDrawerServices() {
    const host = currentDrawerHostData;
    const targets = getDrawerServiceSelection().map(index => ({
        type: 'service',
        host_name: host.host_name,
        service_description: host.services[index].service_description
    }));
    openConfigDeleteDialog(targets, () => {
        loadCurrentTabData();
        if (currentDrawerHostData?.host_name === host.host_name) openHostConfigDrawer(host.host_name);
    });
}

async function submitHostDrawerEdit() {
    if (!currentDrawerHostData) return;
    const btn = document.getElementById('drawerSaveBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = '검증 및 반영 중...';
    }

    const hostName = document.getElementById('drawerHostName').value.trim();
    const alias = document.getElementById('drawerHostAlias').value.trim();
    const address = document.getElementById('drawerHostAddr').value.trim();
    const template = document.getElementById('drawerHostTemplate').value.trim();
    const checkCmd = document.getElementById('drawerHostCheckCmd').value.trim();
    const checkIntv = parseInt(document.getElementById('drawerHostCheckIntv').value, 10) || 1;
    const retryIntv = parseInt(document.getElementById('drawerHostRetryIntv').value, 10) || 1;
    const maxAttempts = parseInt(document.getElementById('drawerHostMaxAttempts').value, 10) || 3;
    const notifEnabled = document.getElementById('drawerHostNotifEnabled').checked ? 1 : 0;

    const payload = {
        is_edit: true,
        host_name: hostName,
        alias: alias,
        address: address,
        use: template,
        check_command: checkCmd,
        check_interval: checkIntv,
        retry_interval: retryIntv,
        max_check_attempts: maxAttempts,
        notifications_enabled: notifEnabled,
        hostgroups: currentDrawerSelectedHostgroups
    };

    try {
        const res = await fetch('api.php?action=save_host', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (json.success) {
            showToast(json.message, 'success');
            closeHostConfigDrawer();
            if (AppState.currentTab === 'hosts') loadHostsView();
            else if (AppState.currentTab === 'hostgroups') loadHostgroupsView();
            else if (AppState.currentTab === 'config') loadConfigView();
        } else {
            showToast(json.message || '호스트 수정 실패', 'error');
            if (btn) {
                btn.disabled = false;
                btn.textContent = '변경사항 저장 및 반영';
            }
        }
    } catch (e) {
        showToast('네트워크 오류: ' + e.message, 'error');
        if (btn) {
            btn.disabled = false;
            btn.textContent = '변경사항 저장 및 반영';
        }
    }
}


let editingServiceOriginalDesc = null;

function editServiceInDrawer(hostName, serviceDesc, checkCmd) {
    const box = document.getElementById("drawerAddServiceBox");
    if (!box) return;
    box.style.display = "block";

    const titleEl = document.getElementById("drawerAddServiceTitle");
    if (titleEl) titleEl.textContent = "서비스 편집";

    const descInput = document.getElementById("drawerNewSvcDesc");
    const cmdInput = document.getElementById("drawerNewSvcCmd");
    const saveBtn = document.getElementById("drawerSaveSvcBtn");

    if (descInput) descInput.value = serviceDesc;
    if (cmdInput) cmdInput.value = checkCmd;

    const service = currentDrawerHostData?.services?.find(item => item.service_description === serviceDesc);
    document.getElementById("drawerSvcCheckIntv").value = service?.check_interval ?? "";
    editingServiceOriginalDesc = serviceDesc;

    if (saveBtn) {
        saveBtn.textContent = "저장 및 반영";
        saveBtn.onclick = function() { submitDrawerSaveService(hostName, true); };
    }

    descInput.focus();
}

function resetDrawerServiceForm(hostName) {
    editingServiceOriginalDesc = null;
    const box = document.getElementById("drawerAddServiceBox");
    if (!box) return;
    box.style.display = "none";

    const titleEl = document.getElementById("drawerAddServiceTitle");
    if (titleEl) titleEl.textContent = "새 서비스 추가";

    const descInput = document.getElementById("drawerNewSvcDesc");
    const cmdInput = document.getElementById("drawerNewSvcCmd");
    const saveBtn = document.getElementById("drawerSaveSvcBtn");

    if (descInput) descInput.value = "";
    if (cmdInput) cmdInput.value = "";
    document.getElementById("drawerSvcCheckIntv").value = "";

    if (saveBtn) {
        saveBtn.textContent = "서비스 등록";
        saveBtn.onclick = function() { submitDrawerSaveService(hostName, false); };
    }
}

async function submitDrawerSaveService(hostName, isEdit = false) {
    const desc = document.getElementById("drawerNewSvcDesc").value.trim();
    const cmd = document.getElementById("drawerNewSvcCmd").value.trim();
    if (!desc || !cmd) {
        showToast("서비스 이름과 명령어를 모두 입력해주세요.", "error");
        return;
    }

    const interval = document.getElementById("drawerSvcCheckIntv");
    if (!interval.reportValidity()) return;

    const actionText = isEdit ? "서비스 편집" : "서비스 등록";
    showToast(`'${desc}' ${actionText} 및 검증 중...`, "info");
    try {
        const payload = {
            host_name: hostName,
            service_description: desc,
            check_command: cmd,
            check_interval: interval.value,
            is_edit: isEdit ? 1 : 0
        };
        if (isEdit && editingServiceOriginalDesc) {
            payload.original_service_description = editingServiceOriginalDesc;
        }

        const res = await fetch("api.php?action=save_service", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (json.success) {
            showToast(json.message || `${actionText} 완료`, "success");
            resetDrawerServiceForm(hostName);
            openHostConfigDrawer(hostName);
            if (AppState.currentTab === "hosts") loadHostsView();
            else if (AppState.currentTab === "hostgroups") loadHostgroupsView();
        } else {
            showToast(json.message || `${actionText} 실패`, "error");
        }
    } catch (e) {
        showToast("네트워크 오류: " + e.message, "error");
    }
}

const alarmPeriods = {today: '오늘', '7d': '최근 7일', '30d': '최근 30일', custom: '기간 지정'};
AppState.filters.alarms = {period: '7d', top: 20, from: '', to: '', ranking: 'services'};
let alarmStatsRequest;

function alarmDate(days = 0) {
    return new Date(Date.now() - days * 86400000 + 9 * 3600000).toISOString().slice(0, 10);
}

function setAlarmPeriod(period) {
    const filters = AppState.filters.alarms;
    filters.period = period;
    if (period === 'custom') {
        filters.from ||= alarmDate(6);
        filters.to ||= alarmDate();
    }
    loadAlarmStatsView();
}

function submitAlarmRange(form) {
    const {from, to} = form.elements;
    Object.assign(AppState.filters.alarms, {from: from.value, to: to.value});
    loadAlarmStatsView();
}

async function loadAlarmStatsView(silent = false) {
    if (silent) return;
    const panel = document.getElementById('view-alarms');
    const {period, top, from, to, ranking} = AppState.filters.alarms;
    alarmStatsRequest?.abort();
    const request = new AbortController();
    alarmStatsRequest = request;
    panel.innerHTML = `
        <div class="filter-bar alarm-filters">
            <div class="segmented-control" role="group" aria-label="조회 기간">
                ${Object.entries(alarmPeriods).map(([key, label]) =>
                    `<button type="button" class="segment-btn ${period === key ? 'active' : ''}" aria-pressed="${period === key}" onclick="setAlarmPeriod('${key}')">${label}</button>`).join('')}
            </div>
            ${period === 'custom' ? `<form class="alarm-range" onsubmit="event.preventDefault(); submitAlarmRange(this)">
                <label>시작일 <input type="date" name="from" class="modal-input" required value="${escapeHtml(from)}" min="${alarmDate(90)}" max="${alarmDate()}"></label>
                <label>종료일 <input type="date" name="to" class="modal-input" required value="${escapeHtml(to)}" min="${alarmDate(90)}" max="${alarmDate()}"></label>
                <button class="btn btn-primary btn-sm">조회</button></form>` : ''}
            <div class="alarm-filter-actions">
                <label class="alarm-top">순위 <select class="modal-input" onchange="AppState.filters.alarms.top = Number(this.value); loadAlarmStatsView();">
                    ${[10, 20, 50, 100].map(n => `<option value="${n}" ${top === n ? 'selected' : ''}>Top ${n}</option>`).join('')}
                </select></label>
                <button type="button" class="btn btn-secondary btn-sm" onclick="loadAlarmStatsView()">다시 조회</button>
            </div>
        </div>
        <div class="text-sub" id="alarmStatsBody" aria-live="polite">알림 기록을 읽는 중…</div>`;
    const body = panel.querySelector('#alarmStatsBody');
    const query = new URLSearchParams({action: 'alarm_stats', period, top});
    if (period === 'custom') {
        query.set('from', from);
        query.set('to', to);
    }
    try {
        const response = await fetch('api.php?' + query, {signal: request.signal});
        const report = await response.json();
        if (!body.isConnected || AppState.currentTab !== 'alarms') return;
        if (!response.ok || !report.success) throw new Error(report.message || '조회 실패');
        renderAlarmStats(body, report, ranking);
    } catch (error) {
        if (error.name !== 'AbortError' && body.isConnected) body.textContent = '알람 통계 조회 실패 · ' + error.message;
    }
}

function renderAlarmChart(title, entries, hourly = false) {
    const max = Math.max(1, ...entries.map(([, count]) => count));
    return `<section class="toss-card">
        <div class="toss-card-header"><h3 class="toss-card-title">${title}</h3></div>
        <div class="toss-card-body"><div class="alarm-chart${hourly ? ' alarm-chart-hourly' : ''}" aria-label="${title}" role="list">
            ${entries.map(([label, count]) => `<div role="listitem" aria-label="${escapeHtml(label)} ${count}건" title="${escapeHtml(label)} · ${count}건">
                <span class="alarm-chart-bar" style="height:${count / max * 100}%" aria-hidden="true"></span><small aria-hidden="true">${escapeHtml(label)}</small>
            </div>`).join('')}
        </div></div></section>`;
}

function renderAlarmStats(body, report, ranking) {
    const counts = [['장애 알림', report.alarms], ['알림 기준 장애', report.incidents], ['복구 알림', report.recoveries]];
    body.innerHTML = `${report.warnings.map(warning => `<p class="pill pill-warn">${escapeHtml(warning)}</p>`).join('')}
        ${report.available ? `
        <div class="alarm-metrics">${counts.map(([label, n]) => `<div class="stat-card"><span>${label}</span><strong class="stat-value">${n.toLocaleString()}건</strong></div>`).join('')}</div>
        <p class="text-sub text-xs">Nagios 알림 로그 기준 · 같은 대상과 상태의 5초 이내 기록은 1건으로 집계합니다. 장애 지속 시간은 첫 장애 알림부터 복구 알림 또는 조회 종료까지의 추정치입니다.</p>
        ${report.alarms > 0 ? `<div class="alarm-charts">
            ${renderAlarmChart('일별 장애 알림', Object.entries(report.daily).map(([date, count]) => [date.slice(5), count]))}
            ${renderAlarmChart('시간대별 장애 알림 (KST)', report.hourly.map((count, hour) => [String(hour).padStart(2, '0'), count]), true)}
        </div>` : ''}
        <section class="toss-card">
            <div class="toss-card-header"><h3 class="toss-card-title">장애 알림 순위</h3>
                <div class="segmented-control" role="group" aria-label="순위 대상">
                    <button type="button" class="segment-btn" data-alarm-rank="services">서비스</button>
                    <button type="button" class="segment-btn" data-alarm-rank="hosts">호스트</button>
                </div>
            </div>
            <div class="table-responsive" data-alarm-table></div>
        </section>` : ''}`;
    if (!report.available) return;
    const display = mode => {
        AppState.filters.alarms.ranking = mode;
        body.querySelectorAll('[data-alarm-rank]').forEach(button => {
            const current = button.dataset.alarmRank === mode;
            button.classList.toggle('active', current);
            button.setAttribute('aria-pressed', String(current));
        });
        const service = mode === 'services';
        const rows = service ? report.top_services : report.top_hosts;
        const table = body.querySelector('[data-alarm-table]');
        if (!rows.length) {
            table.innerHTML = '<p class="text-sub alarm-empty">선택한 기간의 장애 알림 기록이 없습니다.</p>';
            return;
        }
        table.innerHTML = `<table class="toss-table">
            <thead><tr><th>순위</th><th>호스트</th><th>${service ? '서비스' : '알림 구성'}</th><th>장애 알림</th><th>알림 기준 장애</th><th>추정 지속 시간</th><th>마지막 알림 (KST)</th></tr></thead>
            <tbody>${rows.map((row, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(row.host)}</td>
                <td>${service ? escapeHtml(row.service) + ' ' + Object.entries(row.kinds).map(([kind, count]) =>
                    `<span class="pill pill-${({CRITICAL:'crit', WARNING:'warn', UNKNOWN:'unknown'})[kind] || 'pending'}">${escapeHtml(kind)} ${count}</span>`).join(' ')
                    : `호스트 ${row.host_alarms} · 서비스 ${row.service_alarms}`}</td>
                <td><strong>${row.total.toLocaleString()}</strong></td><td>${row.incidents.toLocaleString()}</td>
                <td>${formatDuration(row.duration)}${row.ongoing ? ' · 복구 기록 없음' : ''}</td><td>${formatUnixTime(row.last_ts)}</td></tr>`).join('')}</tbody></table>`;
    };
    body.querySelectorAll('[data-alarm-rank]').forEach(button => button.addEventListener('click', () => display(button.dataset.alarmRank)));
    display(ranking);
}
