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
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('hosts'); setHostsStateFilter('ALL');" title="호스트 목록 바로가기">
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
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('services'); setServicesStateFilter('ALL');" title="전체 서비스 목록 바로가기">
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
                <div class="stat-card status-card" data-status-accent="${actionableTotal > 0 ? 'critical' : ''}" style="cursor: pointer;" onclick="switchTab('problems'); setProblemsHandledFilter('unhandled');" title="미처리 장애: 점검 중인 대상의 처리되지 않은 HARD 장애">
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
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('problems'); setProblemsHandledFilter('all');" title="전체 이슈 현황 바로가기 (경고, 장애, 알람 제외 포함)">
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
                <div class="stat-card" style="cursor: pointer;" onclick="switchTab('config'); switchConfigSubTab('global');" title="전역 프로세스 제어 설정 바로가기">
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
        const dayRecords = day => {
            const start = Date.parse(day + 'T00:00:00+09:00') / 1000;
            return data.downtimes.filter(row => row.start < start + dayMs / 1000 && row.end > start);
        };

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
                    const records = dayRecords(key);
                    const periods = periodByWeekday[(first + i) % 7];
                    const periodLabel = periods.length ? `<span class="notification-calendar-job notification-calendar-period"
                        title="${escapeHtml('Timeperiods 기본 규칙 · ' + periods.map(period => period.name).join(', '))}">
                        ${escapeHtml(periods[0].name)}${periods.length > 1 ? ` +${periods.length - 1}` : ''}
                    </span>` : '';
                    return `<button type="button" data-day="${key}" aria-pressed="${key === selected}"
                        ${key === today ? 'aria-current="date"' : ''} aria-label="${key}, 다운타임 ${records.length}건${periods.length ? `, Timeperiods 기본 규칙 ${periods.length}개` : ''}">
                        <span class="notification-calendar-date">${i + 1}</span>
                        ${periodLabel}
                        ${records.length ? `<span class="notification-calendar-job notification-calendar-downtime">다운타임 ${records.length}건</span>` : ''}
                    </button>`;
                }).join('');
            const records = dayRecords(selected);
            panel.querySelector('[data-agenda]').innerHTML = `
                <strong>${selected}</strong>
                ${records.length ? `<details class="notification-downtime-list"><summary>다운타임 ${records.length}건</summary><ul>${records.map(row => `
                    <li>${scheduleTargetLink(row.host, row.service)}
                    <span class="text-sub">${formatUnixTime(row.start)} ~ ${formatUnixTime(row.end)}</span>
                    ${row.comment ? `<span class="text-sub">${escapeHtml(row.comment)}</span>` : ''}</li>
                `).join('')}</ul></details>` : '<p class="text-muted text-xs">이 날짜에 등록된 다운타임이 없습니다.</p>'}
                ${renderPeriods()}`;
        }

        panel.addEventListener('click', event => {
            const link = event.target.closest('[data-schedule-target]');
            if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                history.pushState({fromSchedule: true}, '', link.hash);
                showLinkedScheduleTarget(getLinkedScheduleTarget());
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
