<?php

class AlarmController extends BaseController {
    public function stats(): void {
        $period = $this->request->get('period', '7d');
        $from = $this->request->get('from', '');
        $to = $this->request->get('to', '');
        $top = $this->request->get('top', '20');
        if (!is_string($period) || !is_string($from) || !is_string($to) || !is_scalar($top)) {
            $this->error('조회 조건을 확인하세요.');
            return;
        }
        try {
            [$start, $end] = AlarmStats::range($period, $from, $to, time());
        } catch (InvalidArgumentException $error) {
            $this->error($error->getMessage());
            return;
        }
        $this->json(['success' => true] + (new AlarmStats())->report($start, $end, max(5, min(100, (int)$top))));
    }
}
