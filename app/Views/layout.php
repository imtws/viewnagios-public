<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>ViewNagios</title>
    <script>
        (() => {
            const key = 'viewnagios_theme';
            const root = document.documentElement;
            try {
                if (localStorage.getItem(key) === 'dark') root.dataset.theme = 'dark';
            } catch {}
            document.addEventListener('DOMContentLoaded', () => {
                const button = document.getElementById('themeToggle');
                const sync = () => button.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
                sync();
                button.addEventListener('click', () => {
                    const dark = root.dataset.theme !== 'dark';
                    if (dark) root.dataset.theme = 'dark';
                    else delete root.dataset.theme;
                    sync();
                    try { localStorage.setItem(key, dark ? 'dark' : 'light'); } catch {}
                });
            });
        })();
    </script>
    <?php
$cssModules = [
    'variables.css',
    'base.css',
    'layout.css',
    'dashboard.css',
    'hostgroups.css',
    'tables.css',
    'drawers.css',
    'config.css'
];
$cssVer = time();
foreach ($cssModules as $cMod): ?>
    <link rel="stylesheet" href="assets/css/modules/<?php echo $cMod; ?>?v=<?php echo $cssVer; ?>">
<?php endforeach; ?>
    <link rel="stylesheet" href="assets/css/viewnagios.css?v=<?php echo time(); ?>">
    <link rel="icon" type="image/svg+xml" href="assets/favicon.svg">
</head>
<body>

<div class="app-container">
    <?php require __DIR__ . '/partials/sidebar.php'; ?>

    <!-- Main Content Area -->
    <main class="main-area">
        <?php require __DIR__ . '/partials/header.php'; ?>

        <!-- Dynamic Body Views -->
        <div class="content-body">
            <div id="view-tactical" class="tab-view"></div>
            <div id="view-hostgroups" class="tab-view" style="display: none;"></div>
            <div id="view-hosts" class="tab-view" style="display: none;"></div>
            <div id="view-services" class="tab-view" style="display: none;"></div>
            <div id="view-problems" class="tab-view" style="display: none;"></div>
            <div id="view-downtimes" class="tab-view" style="display: none;"></div>
            <div id="view-availability" class="tab-view" style="display: none;"></div>
            <div id="view-alarms" class="tab-view" style="display: none;"></div>
            <div id="view-logs" class="tab-view" style="display: none;"></div>
            <div id="view-config" class="tab-view" style="display: none;"></div>
        </div>
    </main>
</div>

<?php require __DIR__ . '/partials/modals.php'; ?>

<?php
$jsModules = [
    'core.js',
    'ui.js',
    'dashboard.js',
    'hostgroups.js',
    'hosts.js',
    'services.js',
    'issues.js',
    'downtimes.js',
    'logs.js',
    'alarmstats.js',
    'availability.js',
    'config.js',
    'drawer.js'
];
$jsVer = time();
foreach ($jsModules as $mod): ?>
<script src="assets/js/modules/<?php echo $mod; ?>?v=<?php echo $jsVer; ?>"></script>
<?php endforeach; ?>
</body>
</html>
