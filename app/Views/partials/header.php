        <!-- Top Sticky Header -->
        <header class="top-bar">
            <div class="top-bar-title">
                <h2 id="currentViewTitle">대시보드</h2>
            </div>
            <div class="top-bar-actions">
                <button type="button" id="themeToggle" class="btn btn-secondary btn-sm theme-toggle" aria-label="다크 모드" aria-pressed="false" title="다크 모드 전환">
                    <svg class="svg-icon theme-moon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/></svg>
                    <svg class="svg-icon theme-sun" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
                </button>
                <button class="btn btn-secondary btn-sm" onclick="refreshAllData()" title="데이터 즉시 새로고침">
                    <svg class="svg-icon" style="width:13px; height:13px;" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
                    <span>새로고침</span>
                </button>
                <div class="user-badge" title="접속 계정: <?php echo htmlspecialchars($currentUser ?? 'nagiosadmin'); ?>" style="max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; color: var(--toss-text-main); margin-left: 8px; background: var(--toss-bg, #f1f5f9); padding: 4px 10px; border-radius: 20px; border: 1px solid var(--toss-border); cursor: default;">
                    <?php echo htmlspecialchars($currentUser ?? 'nagiosadmin'); ?>
                </div>
            </div>
        </header>
