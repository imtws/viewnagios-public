<?php

class Request {
    private array $get;
    private array $post;
    private array $json;
    private array $server;
    private string $action;
    private string $user;

    public function __construct() {
        $this->get = $_GET;
        $this->post = $_POST;
        $this->server = $_SERVER;

        // Parse JSON body if present
        $this->json = [];
        $raw = file_get_contents('php://input');
        if (!empty($raw)) {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                $this->json = $decoded;
            }
        }

        // Determine action from GET, POST, or JSON body
        $this->action = $this->json['action'] ?? $this->get['action'] ?? $this->post['action'] ?? 'status';

        // Determine current user
        $this->user = $this->server['REMOTE_USER'] ?? $this->server['PHP_AUTH_USER'] ?? 'nagiosadmin';
    }

    public function getMethod(): string {
        return strtoupper($this->server['REQUEST_METHOD'] ?? 'GET');
    }

    public function getAction(): string {
        return $this->action;
    }

    public function getUser(): string {
        return $this->user;
    }

    public function get(string $key, $default = null) {
        return $this->get[$key] ?? $default;
    }

    public function post(string $key, $default = null) {
        return $this->json[$key] ?? $this->post[$key] ?? $default;
    }

    public function input(): array {
        return array_merge($this->post, $this->json);
    }

    public function all(): array {
        return array_merge($this->get, $this->post, $this->json);
    }
}
