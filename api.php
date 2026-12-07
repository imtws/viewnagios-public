<?php
/**
 * ViewNagios - API Front Controller
 */

require_once __DIR__ . '/bootstrap.php';

$request = new Request();
Router::dispatch($request);
