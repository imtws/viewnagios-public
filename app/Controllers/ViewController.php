<?php

class ViewController {
    public function index(): void {
        $currentUser = $_SERVER['REMOTE_USER'] ?? $_SERVER['PHP_AUTH_USER'] ?? 'nagiosadmin';
        require VIEWNAGIOS_APP . '/Views/layout.php';
    }
}
