<?php

class Response {
    public static function json(array $data, int $statusCode = 200): void {
        http_response_code($statusCode);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        exit;
    }

    public static function success(array $data = [], string $message = ''): void {
        $res = array_merge(['success' => true], $data);
        if ($message !== '') {
            $res['message'] = $message;
        }
        self::json($res, 200);
    }

    public static function error(string $message, int $statusCode = 400, array $extra = []): void {
        $res = array_merge(['success' => false, 'message' => $message], $extra);
        self::json($res, $statusCode);
    }
}
