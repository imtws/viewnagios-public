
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
