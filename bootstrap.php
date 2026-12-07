<?php
/**
 * ViewNagios MVC Bootstrap & Autoloader
 */

define('VIEWNAGIOS_ROOT', dirname(__FILE__));
define('VIEWNAGIOS_APP', VIEWNAGIOS_ROOT . '/app');

spl_autoload_register(function ($class) {
    // Strip namespace prefixes if present
    $cleanClass = str_replace(['App\\', 'Core\\', 'Controllers\\', 'Models\\'], '', $class);
    $cleanClass = ltrim($cleanClass, '\\');

    $paths = [
        VIEWNAGIOS_APP . '/Core/' . $cleanClass . '.php',
        VIEWNAGIOS_APP . '/Controllers/' . $cleanClass . '.php',
        VIEWNAGIOS_APP . '/Models/' . $cleanClass . '.php',
        VIEWNAGIOS_ROOT . '/classes/' . $cleanClass . '.php',
    ];

    // Also support fully qualified namespace paths
    $nsPath = VIEWNAGIOS_APP . '/' . str_replace(['App\\', '\\'], ['', '/'], $class) . '.php';
    $paths[] = $nsPath;

    foreach ($paths as $path) {
        if (file_exists($path)) {
            require_once $path;
            return;
        }
    }
});

// Default timezone
date_default_timezone_set('Asia/Seoul');
