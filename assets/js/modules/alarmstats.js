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
