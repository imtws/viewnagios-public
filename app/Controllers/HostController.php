<?php

class HostController extends BaseController {
    public function hostgroups(): void {
        $data = $this->parser->getData();
        $detail = $this->request->get('detail', '');
        if (is_string($detail) && $detail !== '') {
            $group = $data['hostgroups'][$detail] ?? null;
            $this->json(['success' => true, 'hostgroups' => $group ? [$group] : []]);
            return;
        }

        $search = mb_strtolower(trim($this->request->get('search', '')));
        $hgFilter = mb_strtolower(trim($this->request->get('hostgroup', '')));
        $hostFilter = mb_strtolower(trim($this->request->get('host', '')));
        $serviceFilter = mb_strtolower(trim($this->request->get('service', '')));
        $problemOnly = !empty($this->request->get('problem_only'));
        $alarmFilter = trim($this->request->get('alarm_filter', ''));

        $searchKeywords = array_filter(explode(' ', $search), fn($w) => $w !== '');

        $filtered = [];
        foreach ($data['hostgroups'] as $hgName => $hg) {
            if ($problemOnly && empty($hg['counts']['has_problem'])) {
                continue;
            }

            if ($hgFilter !== '') {
                $hgMatch = (mb_stripos($hgName, $hgFilter) !== false || mb_stripos($hg['alias'] ?? '', $hgFilter) !== false || mb_stripos($hg['notes'] ?? '', $hgFilter) !== false);
                if (!$hgMatch) continue;
            }

            if ($hostFilter !== '') {
                $hFound = false;
                foreach ($hg['hosts'] as $h) {
                    if (mb_stripos($h['host_name'], $hostFilter) !== false || mb_stripos($h['alias'] ?? '', $hostFilter) !== false || mb_stripos($h['address'] ?? '', $hostFilter) !== false) {
                        $hFound = true; break;
                    }
                }
                if (!$hFound) continue;
            }

            if ($serviceFilter !== '') {
                $sFound = false;
                foreach ($hg['hosts'] as $h) {
                    if (!empty($h['services'])) {
                        foreach ($h['services'] as $s) {
                            if (mb_stripos($s['service_description'] ?? '', $serviceFilter) !== false) {
                                $sFound = true; break 2;
                            }
                        }
                    }
                }
                if (!$sFound) continue;
            }

            if ($alarmFilter !== '') {
                $hasAlarmMatch = false;
                foreach ($hg['hosts'] as $h) {
                    if ($alarmFilter === 'notif_off' && (isset($h['notifications_enabled']) && (int)$h['notifications_enabled'] === 0)) {
                        $hasAlarmMatch = true; break;
                    }
                    if ($alarmFilter === 'downtime' && (!empty($h['scheduled_downtime_depth']) && (int)$h['scheduled_downtime_depth'] > 0)) {
                        $hasAlarmMatch = true; break;
                    }
                    if ($alarmFilter === 'check_off' && (isset($h['active_checks_enabled']) && (int)$h['active_checks_enabled'] === 0)) {
                        $hasAlarmMatch = true; break;
                    }
                    if ($alarmFilter === 'ack' && (!empty($h['problem_has_been_acknowledged']) && (int)$h['problem_has_been_acknowledged'] > 0)) {
                        $hasAlarmMatch = true; break;
                    }
                    if (!empty($h['services'])) {
                        foreach ($h['services'] as $s) {
                            if ($alarmFilter === 'notif_off' && (isset($s['notifications_enabled']) && (int)$s['notifications_enabled'] === 0)) {
                                $hasAlarmMatch = true; break 2;
                            }
                            if ($alarmFilter === 'downtime' && (!empty($s['scheduled_downtime_depth']) && (int)$s['scheduled_downtime_depth'] > 0)) {
                                $hasAlarmMatch = true; break 2;
                            }
                            if ($alarmFilter === 'check_off' && (isset($s['active_checks_enabled']) && (int)$s['active_checks_enabled'] === 0)) {
                                $hasAlarmMatch = true; break 2;
                            }
                            if ($alarmFilter === 'ack' && (!empty($s['problem_has_been_acknowledged']) && (int)$s['problem_has_been_acknowledged'] > 0)) {
                                $hasAlarmMatch = true; break 2;
                            }
                        }
                    }
                }
                if (!$hasAlarmMatch) continue;
            }

            if (!empty($searchKeywords)) {
                $hgSearchCorpus = mb_strtolower($hgName . ' ' . ($hg['alias'] ?? '') . ' ' . ($hg['notes'] ?? ''));
                $hostsSearchCorpus = '';
                foreach ($hg['hosts'] as $h) {
                    $hostsSearchCorpus .= ' ' . ($h['host_name'] ?? '') . ' ' . ($h['alias'] ?? '') . ' ' . ($h['address'] ?? '');
                }
                $fullCorpus = $hgSearchCorpus . ' ' . mb_strtolower($hostsSearchCorpus);

                $allMatched = true;
                foreach ($searchKeywords as $kw) {
                    if (mb_stripos($fullCorpus, $kw) === false) {
                        $allMatched = false;
                        break;
                    }
                }
                if (!$allMatched) continue;
            }

            $filtered[] = $hg;
        }

        $this->json([
            'success' => true,
            'total' => count($filtered),
            'hostgroups' => $filtered,
            'tactical' => $data['tactical'],
            'timestamp_str' => $data['timestamp_str']
        ]);
    }

    public function hosts(): void {
        $data = $this->parser->getData();
        $exactHost = $this->request->get('exact_host', '');
        $page = max(1, (int)$this->request->get('page', 1));
        $limit = min(200, max(10, (int)$this->request->get('limit', 50)));
        $stateFilter = strtoupper(trim($this->request->get('state', 'ALL')));
        $alarmFilter = trim($this->request->get('alarm_filter', ''));
        $search = mb_strtolower(trim($this->request->get('search', '')));
        $hgFilter = trim($this->request->get('hostgroup', ''));
        $hostFilter = mb_strtolower(trim($this->request->get('host', '')));
        $ipFilter = trim($this->request->get('ip', ''));

        $allHosts = is_string($exactHost) && $exactHost !== ''
            ? (isset($data['hosts'][$exactHost]) ? [$data['hosts'][$exactHost]] : [])
            : array_values($data['hosts']);
        $filtered = [];
        $searchKeywords = array_filter(explode(' ', $search), fn($w) => $w !== '');

        // Map hosts to their hostgroups
        $hostToHgMap = [];
        foreach ($data['hostgroups'] as $hgName => $hgInfo) {
            $members = $hgInfo['members_list'] ?? [];
            if (empty($members) && !empty($hgInfo['hosts'])) {
                foreach ($hgInfo['hosts'] as $hh) {
                    $members[] = $hh['host_name'];
                }
            }
            foreach ($members as $mHost) {
                if (!isset($hostToHgMap[$mHost])) {
                    $hostToHgMap[$mHost] = [];
                }
                if (!in_array($hgName, $hostToHgMap[$mHost], true)) {
                    $hostToHgMap[$mHost][] = $hgName;
                }
            }
        }

        foreach ($allHosts as &$ah) {
            $ah['hostgroups'] = $hostToHgMap[$ah['host_name']] ?? [];
            $ah['hostgroup_str'] = !empty($ah['hostgroups']) ? implode(', ', $ah['hostgroups']) : '-';
        }
        unset($ah);

        $hgMembers = null;
        if ($hgFilter !== '') {
            $hgMembers = [];
            foreach ($data['hostgroups'] as $hgName => $hgInfo) {
                if (mb_stripos($hgName, $hgFilter) !== false || mb_stripos($hgInfo['alias'] ?? '', $hgFilter) !== false) {
                    foreach ($hgInfo['hosts'] as $hh) {
                        $hgMembers[$hh['host_name']] = true;
                    }
                }
            }
        }

        foreach ($allHosts as $h) {
            if ($hgMembers !== null && !isset($hgMembers[$h['host_name']])) {
                continue;
            }

            if ($hostFilter !== '' && mb_stripos($h['host_name'], $hostFilter) === false && mb_stripos($h['alias'] ?? '', $hostFilter) === false) {
                continue;
            }

            if ($ipFilter !== '' && mb_stripos($h['address'] ?? '', $ipFilter) === false) {
                continue;
            }

            if ($stateFilter === 'PROBLEMS') {
                if ($h['state'] === 'UP' && ($h['services_count']['problems'] ?? 0) === 0) {
                    continue;
                }
            } elseif ($stateFilter === 'CHECK_OFF') {
                if (!isset($h['active_checks_enabled']) || (int)$h['active_checks_enabled'] !== 0) {
                    continue;
                }
            } elseif ($stateFilter !== 'ALL' && $h['state'] !== $stateFilter) {
                continue;
            }

            if ($alarmFilter === 'notif_off') {
                if (!isset($h['notifications_enabled']) || (int)$h['notifications_enabled'] !== 0) continue;
            } elseif ($alarmFilter === 'downtime') {
                if (empty($h['scheduled_downtime_depth']) || (int)$h['scheduled_downtime_depth'] <= 0) continue;
            } elseif ($alarmFilter === 'check_off') {
                if (!isset($h['active_checks_enabled']) || (int)$h['active_checks_enabled'] !== 0) continue;
            } elseif ($alarmFilter === 'ack') {
                if (empty($h['problem_has_been_acknowledged']) || (int)$h['problem_has_been_acknowledged'] <= 0) continue;
            }

            if (!empty($searchKeywords)) {
                $corpus = mb_strtolower(($h['host_name'] ?? '') . ' ' . ($h['alias'] ?? '') . ' ' . ($h['address'] ?? '') . ' ' . ($h['hostgroup_str'] ?? '') . ' ' . ($h['plugin_output'] ?? ''));
                $allMatched = true;
                foreach ($searchKeywords as $kw) {
                    if (mb_stripos($corpus, $kw) === false) {
                        $allMatched = false; break;
                    }
                }
                if (!$allMatched) continue;
            }

            $filtered[] = $h;
        }

        // Sort by hostgroup first, then host_name (호스트그룹 순서별로 쪼로록 보여주기)
        usort($filtered, function($a, $b) {
            $hgA = $a['hostgroup_str'] ?? '';
            $hgB = $b['hostgroup_str'] ?? '';
            if ($hgA === '-' && $hgB !== '-') return 1;
            if ($hgA !== '-' && $hgB === '-') return -1;
            $cmp = strnatcasecmp($hgA, $hgB);
            if ($cmp !== 0) return $cmp;
            return strnatcasecmp($a['host_name'] ?? '', $b['host_name'] ?? '');
        });

        $total = count($filtered);
        $offset = ($page - 1) * $limit;
        $items = array_slice($filtered, $offset, $limit);

        $this->json([
            'success' => true,
            'total' => $total,
            'page' => $page,
            'limit' => $limit,
            'total_pages' => max(1, (int)ceil($total / $limit)),
            'hosts' => $items,
            'timestamp_str' => $data['timestamp_str']
        ]);
    }
}
