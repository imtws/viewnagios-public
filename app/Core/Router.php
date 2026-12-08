<?php

class Router {
    private static array $routes = [
        // Status & Tactical
        'tactical' => ['StatusController', 'tactical'],
        'status' => ['StatusController', 'tactical'],
        'problems' => ['StatusController', 'problems'],
        'notification_schedule' => ['StatusController', 'notificationSchedule'],
        'downtimes' => ['StatusController', 'downtimes'],

        // Hosts & Hostgroups
        'hostgroups' => ['HostController', 'hostgroups'],
        'hosts' => ['HostController', 'hosts'],

        // Services
        'services' => ['ServiceController', 'services'],

        // Commands & Actions
        'execute_command' => ['CommandController', 'execute'],
        'notification_delivery_status' => ['ConfigController', 'notificationDeliveryStatus'],
        'global_action' => ['CommandController', 'globalAction'],
        'delete_downtime' => ['CommandController', 'deleteDowntime'],
        'delete_comment' => ['CommandController', 'deleteComment'],

        // Configuration Management
        'get_hostgroups_config' => ['ConfigController', 'getHostgroupsConfig'],
        'save_hostgroup' => ['ConfigController', 'saveHostgroup'],
        'delete_hostgroup' => ['ConfigController', 'deleteHostgroup'],
        'apply_hostgroup_intervals' => ['ConfigController', 'applyHostgroupIntervals'],
        'apply_hostgroup_timeperiod' => ['ConfigController', 'applyHostgroupTimeperiod'],
        'get_commands_config' => ['ConfigController', 'getCommandsConfig'],
        'save_command' => ['ConfigController', 'saveCommand'],
        'delete_command' => ['ConfigController', 'deleteCommand'],
        'save_host' => ['ConfigController', 'saveHost'],
        'get_host_config' => ['ConfigController', 'getHostConfig'],
        'delete_config_targets' => ['ConfigController', 'deleteConfigTargets'],
        'verify_config' => ['ConfigController', 'verify'],
        'reload_nagios' => ['ConfigController', 'reload'],
        'get_templates' => ['ConfigController', 'getTemplates'],
        'save_nagios_paths' => ['ConfigController', 'saveNagiosPaths'],
        'get_monitor_dirs' => ['ConfigController', 'getMonitorDirs'],

        // Service Configuration
        'save_service' => ['ConfigController', 'saveService'],
        'delete_service' => ['ConfigController', 'deleteService'],
        'get_services_for_host' => ['ConfigController', 'getServicesForHost'],

        // Timeperiods
        'get_timeperiods' => ['ConfigController', 'getTimeperiodsConfig'],
        'save_timeperiod' => ['ConfigController', 'saveTimeperiod'],
        'delete_timeperiod' => ['ConfigController', 'deleteTimeperiod'],

        // Logs
        'logs' => ['LogController', 'index'],
        'alarm_stats' => ['AlarmController', 'stats'],

        // Availability (SLA)
        'availability' => ['AvailabilityController', 'report'],

        // Audit Logs & Rollback
        'get_audit_logs' => ['AuditController', 'getLogs'],
        'rollback_audit_action' => ['AuditController', 'rollback']
    ];

    public static function dispatch(Request $request): void {
        $action = $request->getAction();

        if (!isset(self::$routes[$action])) {
            Response::error("알 수 없는 API 액션입니다: {$action}", 404);
            return;
        }

        [$controllerClass, $method] = self::$routes[$action];

        if (!class_exists($controllerClass)) {
            Response::error("컨트롤러를 찾을 수 없습니다: {$controllerClass}", 500);
            return;
        }

        $controller = new $controllerClass($request);

        if (!method_exists($controller, $method)) {
            Response::error("컨트롤러 메서드를 찾을 수 없습니다: {$controllerClass}@{$method}", 500);
            return;
        }

        try {
            $controller->$method();
        } catch (\Throwable $e) {
            Response::error('내부 서버 오류: ' . $e->getMessage(), 500);
        }
    }
}
