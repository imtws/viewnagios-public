<?php

class CommandController extends BaseController {
    public function execute(): void {
        $input = $this->request->input();
        $actionType = $input['action_type'] ?? '';
        $targets = $input['targets'] ?? [];
        $params = $input['params'] ?? [];

        if (empty($actionType) || empty($targets) || !is_array($targets)) {
            $this->error('작업 유형 또는 대상 목록이 올바르지 않습니다.');
            return;
        }

        if (in_array($actionType, ['custom_notification', 'add_comment'], true)) {
            if ($this->request->getMethod() !== 'POST' || !is_array($params)) {
                $this->error('알림 요청 형식이 올바르지 않습니다.');
                return;
            }
            $params = ['author' => $this->request->getUser(), 'comment' => $params['comment'] ?? ''];
        }

        $res = $this->commander->executeBulkAction($actionType, $targets, $params);
        if ($res['success']) {
            $extra = !empty($res['downtime']) ? ['downtime' => $res['downtime']] : [];
            $auditId = $this->audit->recordAction($this->request->getUser(), $actionType, $targets, $params, $extra);
            $res['audit_id'] = $auditId;
        }

        $this->json($res);
    }

    public function globalAction(): void {
        $input = $this->request->input();
        $globalAction = $input['global_action'] ?? '';
        $params = $input['params'] ?? [];

        if (empty($globalAction)) {
            $this->error('전역 작업 유형이 지정되지 않았습니다.');
            return;
        }

        $res = $this->commander->executeGlobalAction($globalAction, $params);
        if ($res['success']) {
            $this->audit->recordAction(
                $this->request->getUser(),
                'global_' . $globalAction,
                [['type' => 'global', 'name' => 'Nagios Daemon']],
                $params
            );
        }

        $this->json($res);
    }

    public function deleteDowntime(): void {
        $input = $this->request->input();
        $type = $input['type'] ?? 'host';
        $id = (int)($input['downtime_id'] ?? 0);

        if ($id <= 0 || !in_array($type, ['host', 'service'], true)) {
            $this->error('다운타임 ID가 유효하지 않습니다.');
            return;
        }

        $target = $this->findRecordTarget('downtimes', 'downtime_id', $type, $id);
        $res = $this->commander->deleteDowntime($type, $id);
        if (!empty($res['success'])) {
            $this->audit->recordAction(
                $this->request->getUser(),
                'delete_downtime',
                [$target],
                ['type' => $type, 'downtime_id' => $id]
            );
        }
        $this->json($res);
    }

    public function deleteComment(): void {
        $input = $this->request->input();
        $type = $input['type'] ?? 'host';
        $id = (int)($input['comment_id'] ?? 0);

        if ($id <= 0 || !in_array($type, ['host', 'service'], true)) {
            $this->error('코멘트 ID가 유효하지 않습니다.');
            return;
        }

        $target = $this->findRecordTarget('comments', 'comment_id', $type, $id);
        $res = $this->commander->deleteComment($type, $id);
        if (!empty($res['success'])) {
            $this->audit->recordAction(
                $this->request->getUser(),
                'delete_comment',
                [$target],
                ['type' => $type, 'comment_id' => $id]
            );
        }
        $this->json($res);
    }
    private function findRecordTarget(string $group, string $field, string $type, int $id): array {
        $records = $this->parser->getData()[$group][$type] ?? [];
        foreach ($records as $row) {
            if ((int) ($row[$field] ?? 0) === $id) {
                return NagiosAudit::recordTarget($type, $field, $id, $row);
            }
        }
        return NagiosAudit::recordTarget($type, $field, $id);
    }

}
