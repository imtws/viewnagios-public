<?php

class LogController extends BaseController {
    public function index(): void {
        $page = max(1, (int)$this->request->get('page', 1));
        $limit = min(200, max(10, (int)$this->request->get('limit', 100)));
        $filter = [
            'type' => $this->request->get('type', 'all'),
            'state' => $this->request->get('state', 'all'),
            'search' => $this->request->get('search', '')
        ];

        $logs = $this->logReader->getLogs($filter, $limit, $page);
        $this->json(array_merge(['success' => true], $logs));
    }
}
