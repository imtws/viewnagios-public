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
