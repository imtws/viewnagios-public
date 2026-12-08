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
