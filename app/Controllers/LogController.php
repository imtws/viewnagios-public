<?php

class LogController extends BaseController {
    public function index(): void {
        $page = max(1, (int)$this->request->get('page', 1));
        $limit = min(200, max(10, (int)$this->request->get('limit', 100)));
        $period = $this->request->get('period', '24h');
        $from = $this->request->get('from', '');
        $to = $this->request->get('to', '');
        if (!in_array($period, ['24h', '7d', 'custom'], true) || !is_string($from) || !is_string($to)) {
            $this->error('조회 기간을 확인하세요.');
            return;
        }
        $now = time();
        try {
            [$start, $end] = $period === 'custom'
                ? AlarmStats::range('custom', $from, $to, $now)
                : [$now - ($period === '7d' ? 7 : 1) * 86400, $now];
        } catch (InvalidArgumentException $error) {
            $this->error($error->getMessage());
            return;
        }
        $filter = [
            'start' => $start, 'end' => $end,
            'type' => $this->request->get('type', 'all'),
            'state' => $this->request->get('state', 'all'),
            'search' => $this->request->get('search', '')
        ];

        $logs = $this->logReader->getLogs($filter, $limit, $page);
        $this->json(array_merge(['success' => true], $logs));
    }
}
