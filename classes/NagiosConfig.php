<?php

class NagiosConfig {
    private string $hostgroupFile;
    private string $commandsFile;
    private string $timeperiodsFile;
    private string $customDir;
    private string $nagiosBinary;
    private string $nagiosCfg;

    public function __construct(
        string $hostgroupFile = '/etc/nagios/objects/hostgroup.cfg',
        string $commandsFile = '/etc/nagios/objects/commands.cfg',
        string $timeperiodsFile = '/etc/nagios/objects/timeperiods.cfg',
        string $customDir = '/etc/nagios/objects/Monitor/viewnagios',
        string $nagiosBinary = '/usr/sbin/nagios',
        string $nagiosCfg = '/etc/nagios/nagios.cfg'
    ) {
        $this->hostgroupFile = $hostgroupFile;
        $this->commandsFile = $commandsFile;
        $this->timeperiodsFile = $timeperiodsFile;
        $this->customDir = $customDir;
        $this->nagiosBinary = $nagiosBinary;
        $this->nagiosCfg = $nagiosCfg;
    }

    /**
     * Run nagios pre-flight verification
     */
    public function verify(): array {
        $cmd = "sudo {$this->nagiosBinary} -v {$this->nagiosCfg} 2>&1";
        $output = [];
        $returnVar = 0;
        exec($cmd, $output, $returnVar);
        $text = implode("\n", $output);

        $hasErrors = ($returnVar !== 0) || (strpos($text, 'Total Errors:   0') === false && strpos($text, 'Total Errors: 0') === false);

        return [
            'valid' => !$hasErrors,
            'return_code' => $returnVar,
            'output' => $text,
            'lines' => $output
        ];
    }

    /**
     * Reload nagios daemon
     */
    public function reload(): array {
        $verify = $this->verify();
        if (!$verify['valid']) {
            return [
                'success' => false,
                'message' => 'Nagios 사전 검증 실패: 설정 오류가 있어 재기동할 수 없습니다.',
                'verify_output' => $verify['output']
            ];
        }

        $cmd = "sudo /usr/bin/systemctl reload nagios 2>&1";
        $output = [];
        $returnVar = 0;
        exec($cmd, $output, $returnVar);

        return [
            'success' => ($returnVar === 0),
            'message' => ($returnVar === 0) ? 'Nagios가 성공적으로 갱신(Reload)되었습니다.' : 'Nagios 재기동 명령 실패',
            'output' => implode("\n", $output)
        ];
    }

    /* =========================================================================
     * HOSTGROUPS
     * ========================================================================= */

    public function getHostgroupsConfig(): array {
        if (!file_exists($this->hostgroupFile)) {
            return [];
        }

        $content = file_get_contents($this->hostgroupFile);
        $groups = [];
        $pattern = '/define\s+hostgroup\s*\{([^}]+)\}/is';

        if (preg_match_all($pattern, $content, $matches)) {
            foreach ($matches[1] as $block) {
                $item = [];
                $lines = explode("\n", $block);
                foreach ($lines as $line) {
                    $line = trim($line);
                    if ($line === '' || $line[0] === '#') continue;
                    $parts = preg_split('/\s+/', $line, 2);
                    if (count($parts) === 2) {
                        $key = trim($parts[0]);
                        $val = trim($parts[1]);
                        $item[$key] = $val;
                    }
                }
                if (!empty($item['hostgroup_name'])) {
                    $members = [];
                    if (!empty($item['members'])) {
                        $members = array_map('trim', explode(',', $item['members']));
                    }
                    $item['members_list'] = $members;
                    $groups[$item['hostgroup_name']] = $item;
                }
            }
        }

        return $groups;
    }

    private function hostgroupDefinitionPattern(string $name): string {
        return '/^[ \t]*define[ \t]+hostgroup\s*\{(?=[^}]*^[ \t]*hostgroup_name[ \t]+'
            . preg_quote($name, '/') . '[ \t]*(?:[;#]|\r?$))[^}]*\}/m';
    }

    public function saveHostgroup(array $data, bool $isEdit = false): array {
        $name = trim($data['hostgroup_name'] ?? '');
        $alias = trim($data['alias'] ?? $name);
        $notes = trim($data['notes'] ?? '');
        $members = $data['members'] ?? '';
        $members = is_array($members) ? implode(', ', array_filter(array_map('trim', $members))) : trim($members);

        if ($name === '') {
            return ['success' => false, 'message' => '호스트그룹 이름을 입력해주세요.'];
        }

        $content = file_exists($this->hostgroupFile) ? file_get_contents($this->hostgroupFile) : null;
        if ($content === false) return ['success' => false, 'message' => '호스트그룹 파일을 읽을 수 없습니다.'];
        $block = "define hostgroup{\n";
        $block .= "        hostgroup_name   {$name}\n";
        $block .= "        alias            {$alias}\n";
        if ($members !== '') $block .= "        members          {$members}\n";
        if ($notes !== '') $block .= "        notes            {$notes}\n";
        $block .= "}\n";

        $pattern = $this->hostgroupDefinitionPattern($name);
        $exists = preg_match($pattern, $content ?? '') === 1;
        if ($exists && !$isEdit) return ['success' => false, 'message' => "이미 존재하는 호스트그룹입니다: {$name}"];
        if (!$exists && $isEdit) return ['success' => false, 'message' => "편집할 호스트그룹을 찾을 수 없습니다: {$name}"];
        $updated = $exists
            ? preg_replace_callback($pattern, static function () use ($block): string { return rtrim($block); }, $content, 1)
            : ($content ?? '') . "\n\n" . $block;

        return $this->commitStagedConfig([$this->hostgroupFile => $content], [$this->hostgroupFile => $updated],
            "호스트그룹 '{$name}' 설정을 저장하고 Nagios에 반영했습니다.");
    }

    public function deleteHostgroup(string $name): array {
        $name = trim($name);
        if ($name === '') {
            return ['success' => false, 'message' => '호스트그룹 이름을 지정해주세요.'];
        }

        $backupFile = $this->hostgroupFile . '.tmp_bak';
        @copy($this->hostgroupFile, $backupFile);

        $content = file_get_contents($this->hostgroupFile);
        $pattern = '/\n*define\s+hostgroup\s*\{[^}]*hostgroup_name\s+' . preg_quote($name, '/') . '[^}]*\}\n*/is';

        if (!preg_match($pattern, $content)) {
            @unlink($backupFile);
            return ['success' => false, 'message' => "존재하지 않는 호스트그룹입니다: {$name}"];
        }

        $newContent = preg_replace($pattern, "\n\n", $content);
        file_put_contents($this->hostgroupFile, $newContent);

        $verify = $this->verify();
        if (!$verify['valid']) {
            @copy($backupFile, $this->hostgroupFile);
            @unlink($backupFile);
            return [
                'success' => false,
                'message' => '삭제 후 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => "호스트그룹 '{$name}'이(가) 성공적으로 삭제되었습니다."
        ];
    }

    /* =========================================================================
     * COMMANDS
     * ========================================================================= */

    public function getCommandsConfig(): array {
        if (!file_exists($this->commandsFile)) {
            return [];
        }

        $content = file_get_contents($this->commandsFile);
        $commands = [];
        $pattern = '/define\s+command\s*\{([^}]+)\}/is';

        if (preg_match_all($pattern, $content, $matches)) {
            foreach ($matches[1] as $block) {
                $item = [];
                $lines = explode("\n", $block);
                foreach ($lines as $line) {
                    $line = trim($line);
                    if ($line === '' || $line[0] === '#') continue;
                    $parts = preg_split('/\s+/', $line, 2);
                    if (count($parts) === 2) {
                        $key = trim($parts[0]);
                        $val = trim($parts[1]);
                        $item[$key] = $val;
                    }
                }
                if (!empty($item['command_name'])) {
                    $commands[$item['command_name']] = $item;
                }
            }
        }

        return $commands;
    }

    public function saveCommand(array $data, bool $isEdit = false): array {
        $name = trim($data['command_name'] ?? '');
        $line = trim($data['command_line'] ?? '');

        if ($name === '' || $line === '') {
            return ['success' => false, 'message' => '커맨드 이름과 커맨드 라인을 모두 입력해주세요.'];
        }

        $backupFile = $this->commandsFile . '.tmp_bak';
        @copy($this->commandsFile, $backupFile);

        $content = file_exists($this->commandsFile) ? file_get_contents($this->commandsFile) : '';
        $block = "define command{\n";
        $block .= "        command_name    {$name}\n";
        $block .= "        command_line    {$line}\n";
        $block .= "}\n";

        $existingPattern = '/define\s+command\s*\{[^}]*command_name\s+' . preg_quote($name, '/') . '[^}]*\}/is';

        if (preg_match($existingPattern, $content)) {
            if (!$isEdit) {
                @unlink($backupFile);
                return ['success' => false, 'message' => "이미 존재하는 커맨드입니다: {$name}"];
            }
            $newContent = preg_replace($existingPattern, trim($block), $content);
        } else {
            $newContent = rtrim($content) . "\n\n" . $block;
        }

        file_put_contents($this->commandsFile, $newContent);

        $verify = $this->verify();
        if (!$verify['valid']) {
            @copy($backupFile, $this->commandsFile);
            @unlink($backupFile);
            return [
                'success' => false,
                'message' => '설정 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => "커맨드 '{$name}' 설정이 성공적으로 저장되고 Nagios에 반영되었습니다."
        ];
    }

    public function deleteCommand(string $name): array {
        $name = trim($name);
        if ($name === '') {
            return ['success' => false, 'message' => '커맨드 이름을 지정해주세요.'];
        }

        $backupFile = $this->commandsFile . '.tmp_bak';
        @copy($this->commandsFile, $backupFile);

        $content = file_get_contents($this->commandsFile);
        $pattern = '/\n*define\s+command\s*\{[^}]*command_name\s+' . preg_quote($name, '/') . '[^}]*\}\n*/is';

        if (!preg_match($pattern, $content)) {
            @unlink($backupFile);
            return ['success' => false, 'message' => "존재하지 않는 커맨드입니다: {$name}"];
        }

        $newContent = preg_replace($pattern, "\n\n", $content);
        file_put_contents($this->commandsFile, $newContent);

        $verify = $this->verify();
        if (!$verify['valid']) {
            @copy($backupFile, $this->commandsFile);
            @unlink($backupFile);
            return [
                'success' => false,
                'message' => '삭제 후 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => "커맨드 '{$name}'이(가) 성공적으로 삭제되었습니다."
        ];
    }

    /* =========================================================================
     * HOSTS & SERVICES
     * ========================================================================= */

    /**
     * Get list of Monitor customer/project directories
     */
    public function getMonitorDirs(): array {
        $baseDir = '/etc/nagios/objects/Monitor';
        if (!is_dir($baseDir)) {
            return [];
        }

        $nagiosCfgContent = file_exists($this->nagiosCfg) ? file_get_contents($this->nagiosCfg) : '';
        preg_match_all('/^cfg_dir=(\\/etc\\/nagios\\/objects\\/Monitor\\/[^\\s#]+)/m', $nagiosCfgContent, $activeDirs);
        $activeSet = array_flip(array_map(function($d) { return rtrim(basename($d), '/'); }, $activeDirs[1] ?? []));

        $dirs = [];
        $rawDirs = glob($baseDir . '/*', GLOB_ONLYDIR);
        foreach ($rawDirs as $dirPath) {
            $name = basename($dirPath);
            if ($name === '' || $name[0] === '.' || $name === 'backup') continue;

            $cfgCount = count(glob($dirPath . '/*.cfg'));
            $dirs[] = [
                'name' => $name,
                'path' => $dirPath,
                'file_count' => $cfgCount,
                'is_active' => isset($activeSet[$name])
            ];
        }

        usort($dirs, function($a, $b) {
            return strcasecmp($a['name'], $b['name']);
        });

        return $dirs;
    }

    /**
     * 특정 호스트의 상세 설정(IP, 템플릿, 명령, 그룹, 서비스 등)을 cfg 파일에서 파싱하여 반환
     */
    public function getHostConfig(string $hostName): array {
        $hostName = trim($hostName);
        if ($hostName === '') {
            return ['success' => false, 'message' => '호스트명이 비어 있습니다.'];
        }

        $file = $this->findHostCfgFile($hostName);
        if (!$file || !file_exists($file)) {
            return ['success' => false, 'message' => "호스트 '{$hostName}'의 설정 파일을 찾을 수 없습니다."];
        }

        $content = file_get_contents($file);
        $pattern = '/define\s+host\s*\{([^}]+)\}/is';
        $hostConfig = null;

        if (preg_match_all($pattern, $content, $matches)) {
            foreach ($matches[1] as $block) {
                if (preg_match('/\bhost_name\s+' . preg_quote($hostName, '/') . '(?:\s|$)/i', $block)) {
                    $item = ['host_name' => $hostName];
                    foreach (explode("\n", $block) as $line) {
                        $line = trim($line);
                        if ($line === '' || $line[0] === '#' || $line[0] === ';') continue;
                        $parts = preg_split('/\s+/', $line, 2);
                        if (count($parts) === 2) {
                            $key = trim($parts[0]);
                            $val = trim($parts[1]);
                            $val = preg_replace('/\s*[;#].*$/', '', $val);
                            $item[$key] = $val;
                        }
                    }
                    $hostConfig = $item;
                    break;
                }
            }
        }

        if (!$hostConfig) {
            return ['success' => false, 'message' => "파일 내에서 '{$hostName}' 호스트 정의를 파싱할 수 없습니다.", 'file' => $file];
        }

        $folder = basename(dirname($file));
        $hostConfig['folder'] = $folder;
        $hostConfig['file'] = $file;

        // Current hostgroups from hostgroup.cfg
        $hgContent = file_exists($this->hostgroupFile) ? file_get_contents($this->hostgroupFile) : '';
        $matchedGroups = [];
        if (preg_match_all('/define\s+hostgroup\s*\{([^}]+)\}/is', $hgContent, $hgMatches)) {
            foreach ($hgMatches[1] as $hgBlock) {
                $hgName = '';
                $hgMembers = [];
                foreach (explode("\n", $hgBlock) as $line) {
                    $line = trim($line);
                    if ($line === '' || $line[0] === '#') continue;
                    $parts = preg_split('/\s+/', $line, 2);
                    if (count($parts) === 2) {
                        if ($parts[0] === 'hostgroup_name') $hgName = trim($parts[1]);
                        if ($parts[0] === 'members') $hgMembers = array_map('trim', explode(',', $parts[1]));
                    }
                }
                if ($hgName !== '' && in_array($hostName, $hgMembers)) {
                    $matchedGroups[] = $hgName;
                }
            }
        }

        if (!empty($hostConfig['hostgroups'])) {
            $inlineGroups = array_map('trim', explode(',', $hostConfig['hostgroups']));
            $matchedGroups = array_unique(array_merge($matchedGroups, $inlineGroups));
        }
        $hostConfig['hostgroups'] = array_values($matchedGroups);

        // Fetch services for this host
        $servicesRes = $this->getServicesForHost($hostName);
        $hostConfig['services'] = $servicesRes['services'] ?? [];

        return [
            'success' => true,
            'host' => $hostConfig
        ];
    }

    public function saveHost(array $data): array {
        $isEdit      = !empty($data['is_edit']);
        $hostName    = trim($data['host_name'] ?? '');
        $alias       = trim($data['alias'] ?? $hostName);
        $address     = trim($data['address'] ?? '');
        $template    = trim($data['use'] ?? 'linux-server');
        $checkCmd    = trim($data['check_command'] ?? '');
        $folder      = trim($data['folder'] ?? '');

        $intervals = $this->parseCheckIntervals($data);
        if ($intervals === null) {
            return ['success' => false, 'message' => '점검·재검사 주기를 0보다 큰 숫자로 입력해 주세요.'];
        }

        if ($folder === '') {
            $folder = 'viewnagios';
        }

        // 'generic-host' alone lacks max_check_attempts; fall back to linux-server
        if ($template === 'generic-host') {
            $template = 'linux-server';
        }
        $hostgroups = $data['hostgroups'] ?? [];
        $services   = $data['services']   ?? [];

        if ($hostName === '' || $address === '') {
            return ['success' => false, 'message' => '호스트 이름과 IP 주소(Address)를 입력해주세요.'];
        }

        // Validate host name format
        if (!preg_match('/^[a-zA-Z0-9_\-\.]+$/', $hostName)) {
            return ['success' => false, 'message' => '호스트 이름은 영문, 숫자, 하이픈(-), 밑줄(_), 점(.)만 사용할 수 있습니다.'];
        }

        // =========================================================================
        // EDIT EXISTING HOST
        // =========================================================================
        if ($isEdit) {
            $targetFile = $this->findHostCfgFile($hostName);
            if (!$targetFile || !file_exists($targetFile)) {
                return ['success' => false, 'message' => "수정할 호스트 '{$hostName}'의 설정 파일을 찾을 수 없습니다."];
            }
            $targetDir = dirname($targetFile);
            $folder = basename($targetDir);
            $backupFile = $targetFile . '.tmp_bak';
            @copy($targetFile, $backupFile);

            $targetContent = file_get_contents($targetFile);
            $hostPattern = '/define\s+host\s*\{[^}]*host_name\s+' . preg_quote($hostName, '/') . '(?:\s|$)[^}]*\}/is';

            if (!preg_match($hostPattern, $targetContent)) {
                @unlink($backupFile);
                return ['success' => false, 'message' => "파일 내에서 '{$hostName}'의 define host 블록을 찾을 수 없습니다."];
            }

            // Build updated host block
            $newHostBlock  = "define host{\n";
            $newHostBlock .= "        use             {$template}\n";
            $newHostBlock .= "        host_name       {$hostName}\n";
            $newHostBlock .= "        alias           {$alias}\n";
            $newHostBlock .= "        address         {$address}\n";
            if ($checkCmd !== '') {
                $newHostBlock .= "        check_command   {$checkCmd}\n";
            }
            foreach ($intervals as $key => $value) {
                $newHostBlock .= "        {$key}  {$value}\n";
            }
            if (!empty($data['max_check_attempts'])) {
                $newHostBlock .= "        max_check_attempts " . intval($data['max_check_attempts']) . "\n";
            }
            if (isset($data['notifications_enabled'])) {
                $newHostBlock .= "        notifications_enabled " . intval($data['notifications_enabled']) . "\n";
            }
            if (!empty($data['notes'])) {
                $newHostBlock .= "        notes           " . trim($data['notes']) . "\n";
            }
            $newHostBlock .= "}";

            $updatedContent = preg_replace($hostPattern, $newHostBlock, $targetContent, 1);
            file_put_contents($targetFile, $updatedContent);

            // Synchronize hostgroup.cfg memberships
            $hgBackups = [];
            if (file_exists($this->hostgroupFile)) {
                $hgContent = file_get_contents($this->hostgroupFile);
                $hgBackup = $this->hostgroupFile . '.tmp_bak';
                @copy($this->hostgroupFile, $hgBackup);
                $hgBackups[] = $hgBackup;

                $targetGroups = is_array($hostgroups) ? array_map('trim', $hostgroups) : [];

                // 1) Sync membership
                $hgPattern = '/(define\s+hostgroup\s*\{[^}]*hostgroup_name\s+([^\s}]+)[^}]*members\s+)([^}\n]+)/is';
                if (preg_match_all($hgPattern, $hgContent, $m, PREG_SET_ORDER)) {
                    foreach ($m as $match) {
                        $fullPrefix = $match[1];
                        $groupName = trim($match[2]);
                        $currentMembers = array_values(array_filter(array_map('trim', explode(',', $match[3]))));
                        $inCurrent = in_array($hostName, $currentMembers);
                        $inTarget = in_array($groupName, $targetGroups);

                        if ($inCurrent && !$inTarget) {
                            $newMembers = array_values(array_diff($currentMembers, [$hostName]));
                            $newStr = implode(', ', $newMembers);
                            $searchRegex = '/(define\s+hostgroup\s*\{[^}]*hostgroup_name\s+' . preg_quote($groupName, '/') . '[^}]*members\s+)[^}\n]+/is';
                            $hgContent = preg_replace($searchRegex, '$1' . $newStr, $hgContent, 1);
                        } elseif (!$inCurrent && $inTarget) {
                            $currentMembers[] = $hostName;
                            $newStr = implode(', ', $currentMembers);
                            $searchRegex = '/(define\s+hostgroup\s*\{[^}]*hostgroup_name\s+' . preg_quote($groupName, '/') . '[^}]*members\s+)[^}\n]+/is';
                            $hgContent = preg_replace($searchRegex, '$1' . $newStr, $hgContent, 1);
                        }
                    }
                }

                // 2) Groups without members line
                foreach ($targetGroups as $tgName) {
                    if ($tgName === '') continue;
                    $tgPattern = '/define\s+hostgroup\s*\{[^}]*hostgroup_name\s+' . preg_quote($tgName, '/') . '[^}]*members\s+/is';
                    if (!preg_match($tgPattern, $hgContent)) {
                        $noMembersPattern = '/(define\s+hostgroup\s*\{[^}]*hostgroup_name\s+' . preg_quote($tgName, '/') . '[^}]*)(\})/is';
                        if (preg_match($noMembersPattern, $hgContent)) {
                            $hgContent = preg_replace($noMembersPattern, "$1        members          {$hostName}\n$2", $hgContent, 1);
                        }
                    }
                }

                file_put_contents($this->hostgroupFile, $hgContent);
            }

            // Pre-flight check
            $verify = $this->verify();
            if (!$verify['valid']) {
                @copy($backupFile, $targetFile);
                @unlink($backupFile);
                if (!empty($hgBackups)) {
                    @copy($this->hostgroupFile . '.tmp_bak', $this->hostgroupFile);
                    @unlink($this->hostgroupFile . '.tmp_bak');
                }
                return [
                    'success' => false,
                    'message' => '설정 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                    'verify_output' => $verify['output']
                ];
            }

            @unlink($backupFile);
            if (!empty($hgBackups)) {
                @unlink($this->hostgroupFile . '.tmp_bak');
            }
            $this->reload();

            return [
                'success' => true,
                'message' => "호스트 '{$hostName}'의 설정을 저장하고 Nagios에 반영했습니다.",
                'file' => $targetFile,
                'folder' => $folder
            ];
        }

        // =========================================================================
        // CREATE NEW HOST
        // =========================================================================

        // Validate folder name format
        if (!preg_match('/^[a-zA-Z0-9_\-]+$/', $folder)) {
            return ['success' => false, 'message' => '폴더 이름은 영문, 숫자, 하이픈(-), 밑줄(_)만 사용할 수 있습니다.'];
        }

        $baseMonitorDir = dirname($this->nagiosCfg) . '/objects/Monitor';
        $targetDir = $baseMonitorDir . '/' . $folder;
        $targetFile = $targetDir . '/' . $hostName . '.cfg';
        if (is_link($targetDir)) {
            return ['success' => false, 'message' => '심볼릭 링크로 연결된 모니터링 폴더는 선택할 수 없습니다.'];
        }
        if (file_exists($targetFile) || is_link($targetFile) || $this->findHostCfgFile($hostName)) {
            return ['success' => false, 'message' => "이미 존재하는 호스트입니다: {$hostName}"];
        }

        $nagiosCfg = file_get_contents($this->nagiosCfg);
        if ($nagiosCfg === false) return ['success' => false, 'message' => 'Nagios 설정 파일을 읽을 수 없습니다.'];
        preg_match_all('/^[ \t]*cfg_dir[ \t]*=[ \t]*([^\r\n]+)/m', $nagiosCfg, $directories);
        $registered = false;
        foreach ($directories[1] as $directory) {
            $directory = rtrim(trim($directory), '/');
            if ($directory !== '' && ($targetDir === $directory || strpos($targetDir, $directory . '/') === 0)) {
                $registered = true;
                break;
            }
        }

        $originals = [$targetFile => null];
        $changes = [];
        if (!$registered) {
            $originals[$this->nagiosCfg] = $nagiosCfg;
            $changes[$this->nagiosCfg] = $nagiosCfg . "\ncfg_dir={$targetDir}\n";
        }

        $cfgIntervals = '';
        foreach ($intervals as $key => $value) {
            $cfgIntervals .= "        {$key}   {$value}\n";
        }

        // Build host block
        $cfg  = "###############################################################################\n";
        $cfg .= "# HOST DEFINITION: {$hostName}\n";
        $cfg .= "# Folder: Monitor/{$folder}\n";
        $cfg .= "# Generated by ViewNagios at " . date('Y-m-d H:i:s') . "\n";
        $cfg .= "###############################################################################\n\n";

        $cfg .= "define host{\n";
        $cfg .= "        use             {$template}\n";
        $cfg .= "        host_name       {$hostName}\n";
        $cfg .= "        alias           {$alias}\n";
        $cfg .= "        address         {$address}\n";
        // Only write check_command when explicitly provided; otherwise inherit from template
        if ($checkCmd !== '') {
            $cfg .= "        check_command   {$checkCmd}\n";
        }
        $cfg .= $cfgIntervals . "}\n\n";

        // Add services
        $cfg .= "###############################################################################\n";
        $cfg .= "# SERVICE DEFINITIONS\n";
        $cfg .= "###############################################################################\n\n";

        if (empty($services)) {
            // Default Ping service
            $services = [
                [
                    'service_description' => 'PING',
                    'check_command' => 'check_ping!3000.0,80%!5000.0,100%',
                    'use' => 'generic-service'
                ]
            ];
        }

        foreach ($services as $svc) {
            $sDesc = trim($svc['service_description'] ?? '');
            $sCmd = trim($svc['check_command'] ?? '');
            $sUse = trim($svc['use'] ?? 'generic-service');
            if ($sDesc === '' || $sCmd === '') continue;

            $cfg .= "define service{\n";
            $cfg .= "        use                             {$sUse}\n";
            $cfg .= "        host_name                       {$hostName}\n";
            $cfg .= "        service_description             {$sDesc}\n";
            $cfg .= "        check_command                   {$sCmd}\n";
            $cfg .= "}\n\n";
        }

        $changes[$targetFile] = $cfg;
        if (!empty($hostgroups) && is_array($hostgroups)) {
            $groupConfig = file_get_contents($this->hostgroupFile);
            if ($groupConfig === false) return ['success' => false, 'message' => '호스트그룹 설정을 읽을 수 없습니다.'];
            $updatedGroups = $groupConfig;
            foreach (array_unique($hostgroups) as $group) {
                $group = trim($group);
                if ($group === '') continue;
                $updatedGroups = preg_replace_callback($this->hostgroupDefinitionPattern($group), static function (array $match) use ($hostName): string {
                    $pattern = '/^([ \t]*members[ \t]+)([^\r\n;#]*)([;#][^\r\n]*)?/m';
                    if (preg_match($pattern, $match[0])) {
                        return preg_replace_callback($pattern, static function (array $line) use ($hostName): string {
                            $members = array_map('trim', explode(',', $line[2]));
                            if (in_array($hostName, $members, true)) return $line[0];
                            $list = trim($line[2]);
                            $comment = isset($line[3]) ? ' ' . $line[3] : '';
                            return $line[1] . ($list === '' ? '' : $list . ', ') . $hostName . $comment;
                        }, $match[0], 1);
                    }
                    return rtrim(substr($match[0], 0, -1)) . "\n        members  {$hostName}\n}";
                }, $updatedGroups, 1, $matched);
                if ($updatedGroups === null || $matched !== 1) {
                    return ['success' => false, 'message' => "호스트그룹 설정을 찾을 수 없습니다: {$group}"];
                }
            }
            $originals[$this->hostgroupFile] = $groupConfig;
            $changes[$this->hostgroupFile] = $updatedGroups;
        }

        $createdDir = !is_dir($targetDir);
        if ($createdDir && !mkdir($targetDir, 0775)) {
            return ['success' => false, 'message' => "모니터링 폴더를 생성할 수 없습니다: {$folder}"];
        }
        $result = $this->commitStagedConfig($originals, $changes,
            "호스트 '{$hostName}' 설정을 'Monitor/{$folder}'에 생성하고 Nagios에 반영했습니다.");
        if (!$result['success'] && $createdDir) @rmdir($targetDir);
        return $result + ['file' => $targetFile, 'folder' => $folder];
    }

    // ─────────────────────────────────────────────────────────────────
    // SERVICE MANAGEMENT
    // ─────────────────────────────────────────────────────────────────

    /**
     * 호스트 cfg 파일에서 해당 호스트의 cfg 파일 경로를 찾는다
     */
    private function findHostCfgFile(string $hostName): ?string {
        $objectsDir = dirname($this->nagiosCfg) . '/objects';
        $monitorBase = $objectsDir . '/Monitor';
        // 1) Monitor 하위 폴더 전체 탐색
        foreach (glob($monitorBase . '/*/*.cfg') as $file) {
            $content = file_get_contents($file);
            if (preg_match('/define\s+host\s*\{[^}]*host_name\s+' . preg_quote($hostName, '/') . '\s/s', $content)) {
                return $file;
            }
        }
        // 2) objects 직접 하위 cfg
        foreach (glob($objectsDir . '/*.cfg') as $file) {
            $content = file_get_contents($file);
            if (preg_match('/define\s+host\s*\{[^}]*host_name\s+' . preg_quote($hostName, '/') . '\s/s', $content)) {
                return $file;
            }
        }
        return null;
    }

    /**
     * 서비스 추가/수정
     * $data 필수: host_name, service_description, check_command
     * $data 선택: use, check_interval, retry_interval, max_check_attempts,
     *             notification_interval, notifications_enabled, notes
     */
    public function saveService(array $data, bool $isEdit = false): array {
        $hostName    = trim($data['host_name'] ?? '');
        $serviceDesc = trim($data['service_description'] ?? '');
        $checkCmd    = trim($data['check_command'] ?? '');

        if ($hostName === '') {
            return ['success' => false, 'message' => '호스트명이 비어 있습니다.'];
        }
        if ($serviceDesc === '') {
            return ['success' => false, 'message' => '서비스 설명이 비어 있습니다.'];
        }
        if ($checkCmd === '') {
            return ['success' => false, 'message' => '체크 명령어가 비어 있습니다.'];
        }

        // 호스트 cfg 파일 찾기
        $hostFile = $this->findHostCfgFile($hostName);
        if (!$hostFile) {
            return ['success' => false, 'message' => "호스트 '{$hostName}'의 cfg 파일을 찾을 수 없습니다."];
        }

        $content   = file_get_contents($hostFile);
        $backupFile = $hostFile . '.tmp_bak';

        $originalDesc = $isEdit ? trim($data['original_service_description'] ?? $serviceDesc) : $serviceDesc;
        $servicePattern = static function (string $description) use ($hostName): string {
            return '/^[ 	]*define\s+service\s*\{'
                . '(?=[^}]*^[ \t]*host_name[ \t]+' . preg_quote($hostName, '/') . '[ \t]*(?:[;#]|\r?$))'
                . '(?=[^}]*^[ \t]*service_description[ \t]+' . preg_quote($description, '/') . '[ \t]*(?:[;#]|\r?$))'
                . '[^}]*\}/m';
        };
        $existingPattern = $servicePattern($originalDesc);
        if ($isEdit && !preg_match($existingPattern, $content)) {
            return ['success' => false, 'message' => "수정할 개별 서비스 설정을 찾을 수 없습니다: {$originalDesc}"];
        }
        if ((!$isEdit || $originalDesc !== $serviceDesc) && preg_match($servicePattern($serviceDesc), $content)) {
            return ['success' => false, 'message' => "이미 존재하는 서비스입니다: {$serviceDesc} (호스트: {$hostName})"];
        }

        $checkIntv = $data['check_interval'] ?? ($isEdit ? null : 5);
        if ($checkIntv !== null && $checkIntv !== '') {
            if (!is_numeric($checkIntv) || !is_finite((float) $checkIntv) || (float) $checkIntv < 0) {
                return ['success' => false, 'message' => '서비스 점검 주기를 0 이상의 숫자로 입력해 주세요.'];
            }
            $checkIntv = (string) (float) $checkIntv;
        }

        // 서비스 블록 생성
        $use        = trim($data['use'] ?? 'generic-service');
        $retryIntv  = intval($data['retry_interval'] ?? 1);
        $maxAttempts = intval($data['max_check_attempts'] ?? 3);
        $notifIntv  = intval($data['notification_interval'] ?? 60);
        $notifEnabled = intval($data['notifications_enabled'] ?? 1);
        $notes       = trim($data['notes'] ?? '');

        $block  = "\ndefine service{\n";
        $block .= "        use                             {$use}\n";
        $block .= "        host_name                       {$hostName}\n";
        $block .= "        service_description             {$serviceDesc}\n";
        $block .= "        check_command                   {$checkCmd}\n";
        if ($checkIntv !== null && $checkIntv !== '') {
            $block .= "        check_interval                  {$checkIntv}\n";
        }
        if ($retryIntv > 0)   $block .= "        retry_interval                  {$retryIntv}\n";
        if ($maxAttempts > 0) $block .= "        max_check_attempts              {$maxAttempts}\n";
        if ($notifIntv > 0)   $block .= "        notification_interval           {$notifIntv}\n";
        $block .= "        notifications_enabled           {$notifEnabled}\n";
        if ($notes !== '') $block .= "        notes                           {$notes}\n";
        $block .= "        }\n";

        if ($isEdit) {
            $newContent = preg_replace_callback($existingPattern, static function (array $match) use ($serviceDesc, $checkCmd, $checkIntv): string {
                $service = $match[0];
                $settings = ['service_description' => $serviceDesc, 'check_command' => $checkCmd];
                if ($checkIntv !== null) {
                    $settings['check_interval'] = $checkIntv;
                }

                foreach ($settings as $key => $value) {
                    $directive = $key === 'check_interval' ? '(?:normal_)?check_interval' : $key;
                    $pattern = '/^([ \t]*' . $directive . '[ \t]+)[^\r\n;#]*/m';
                    if ($value === '') {
                        $service = preg_replace('/^[ \t]*' . $directive . '[ \t]+[^\r\n]*\r?\n/m', '', $service);
                    } elseif (preg_match($pattern, $service)) {
                        $service = preg_replace_callback($pattern, static function (array $line) use ($value): string {
                            $spacing = substr($line[0], strlen(rtrim($line[0], " \t")));
                            return $line[1] . $value . $spacing;
                        }, $service);
                    } else {
                        $service = rtrim(substr($service, 0, -1)) . "\n        {$key}    {$value}\n    }";
                    }
                }
                return $service;
            }, $content, 1);
        } else {
            // # SERVICE DEFINITIONS 주석 뒤 또는 파일 끝에 추가
            if (strpos($content, '# SERVICE DEFINITIONS') !== false) {
                $newContent = preg_replace('/(# SERVICE DEFINITIONS[^\n]*\n)/', "$1{$block}", $content, 1);
            } else {
                $newContent = $content . "\n###############################################################################\n# SERVICE DEFINITIONS\n###############################################################################\n" . $block;
            }
        }

        if ($newContent === null || !copy($hostFile, $backupFile)) {
            return ['success' => false, 'message' => '서비스 설정 백업에 실패했습니다.'];
        }
        if (file_put_contents($hostFile, $newContent) !== strlen($newContent)) {
            copy($backupFile, $hostFile);
            @unlink($backupFile);
            return ['success' => false, 'message' => '서비스 설정 저장에 실패했습니다.'];
        }

        $verify = $this->verify();
        if (!$verify['valid']) {
            // 롤백
            if (file_exists($backupFile)) {
                copy($backupFile, $hostFile);
                @unlink($backupFile);
            }
            return [
                'success' => false,
                'message' => '설정 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => ($isEdit ? "서비스 '{$serviceDesc}' (호스트: {$hostName})의 설정을 저장했습니다." : "서비스 '{$serviceDesc}'가 호스트 '{$hostName}'에 성공적으로 추가되었습니다."),
            'file'    => $hostFile
        ];
    }

    public function deleteConfigTargets(array $targets): array {
        $lock = fopen($this->nagiosCfg, 'r');
        if (!$lock || !flock($lock, LOCK_EX)) {
            if ($lock) fclose($lock);
            return ['success' => false, 'message' => '설정 잠금을 얻지 못했습니다. 잠시 후 다시 시도해 주세요.'];
        }

        try {
            return $this->applyConfigDeletion($targets);
        } finally {
            fclose($lock);
        }
    }

    private function applyConfigDeletion(array $targets): array {
        $originals = [];
        $changes = [];
        $hosts = array_column(array_filter($targets, static function (array $target): bool {
            return $target['type'] === 'host';
        }), 'host_name');

        // Stage every change before touching any configuration file.
        foreach ($targets as $target) {
            $type = $target['type'];
            $name = $type === 'hostgroup' ? $target['hostgroup_name'] : $target['host_name'];
            $file = $type === 'hostgroup' ? $this->hostgroupFile : $this->findHostCfgFile($name);
            if (!$file || !is_readable($file)) {
                return ['success' => false, 'message' => "설정 파일을 찾을 수 없습니다: {$name}"];
            }
            if (!isset($originals[$file])) {
                $originals[$file] = file_get_contents($file);
                if ($originals[$file] === false) {
                    return ['success' => false, 'message' => "설정 파일을 읽을 수 없습니다: {$name}"];
                }
                $changes[$file] = $originals[$file];
            }

            $key = $type === 'hostgroup' ? 'hostgroup_name' : 'host_name';
            $subject = '(?=[^}]*^[ \t]*' . $key . '[ \t]+' . preg_quote($name, '/') . '[ \t]*(?:[;#]|\r?$))';
            $description = $target['service_description'] ?? '';
            $service = $description === '' ? '' : '(?=[^}]*^[ \t]*service_description[ \t]+'
                . preg_quote($description, '/') . '[ \t]*(?:[;#]|\r?$))';
            $pattern = '/^[ \t]*define[ \t]+' . $type . '\s*\{' . $subject . $service . '[^}]*\}[ \t]*\r?\n?/m';
            // A host deletion already includes its individually defined services.
            $source = $type === 'service' && in_array($name, $hosts, true) ? $originals[$file] : $changes[$file];
            $updated = preg_replace($pattern, '', $source, 1, $count);
            if ($updated === null || $count !== 1) {
                return ['success' => false, 'message' => "삭제할 개별 설정을 찾을 수 없습니다: {$name} {$description}"];
            }
            if ($type === 'service' && in_array($name, $hosts, true)) {
                continue;
            }
            $changes[$file] = $type === 'host'
                ? preg_replace('/^[ \t]*define[ \t]+service\s*\{' . $subject . '[^}]*\}[ \t]*\r?\n?/m', '', $updated)
                : $updated;
        }

        if ($hosts && is_file($this->hostgroupFile)) {
            $file = $this->hostgroupFile;
            if (!isset($originals[$file])) {
                $originals[$file] = file_get_contents($file);
                if ($originals[$file] === false) {
                    return ['success' => false, 'message' => '호스트그룹 설정을 읽을 수 없습니다.'];
                }
                $changes[$file] = $originals[$file];
            }
            $changes[$file] = preg_replace_callback('/^[ \t]*define[ \t]+hostgroup\s*\{[^}]*\}/m', static function (array $group) use ($hosts): string {
                return preg_replace_callback('/^([ \t]*members[ \t]+)([^\r\n;#]*)([^\r\n]*)(\r?\n|$)/m', static function (array $line) use ($hosts): string {
                    $members = array_map('trim', explode(',', $line[2]));
                    $remaining = array_diff($members, $hosts);
                    if ($remaining === $members) return $line[0];
                    if (!$remaining) return $line[3] === '' ? '' : '    ' . $line[3] . $line[4];
                    return $line[1] . implode(',', $remaining) . ($line[3] === '' ? '' : ' ' . $line[3]) . $line[4];
                }, $group[0]);
            }, $changes[$file]);
        }

        return $this->commitStagedConfig($originals, $changes, count($targets) . '개 항목의 삭제를 반영했습니다.');
    }

    private function commitStagedConfig(array $originals, array $changes, string $message): array {
        $changes = array_filter($changes, static function ($change, string $file) use ($originals): bool {
            return $change !== $originals[$file];
        }, ARRAY_FILTER_USE_BOTH);
        foreach ($changes as $file => $change) {
            $original = $originals[$file];
            $writable = $original === null
                ? !file_exists($file) && !is_link($file) && is_writable(dirname($file))
                : is_writable($file) && file_get_contents($file) === $original;
            if (!is_string($change) || !$writable) {
                return ['success' => false, 'message' => '설정 파일이 변경됐거나 쓰기 권한이 없습니다. 목록을 새로고침한 뒤 다시 시도해 주세요.'];
            }
        }

        $written = [];
        $error = '';
        try {
            foreach ($changes as $file => $change) {
                if ($originals[$file] === null) {
                    $handle = @fopen($file, 'x');
                    if (!$handle) throw new RuntimeException('새 설정 파일이 이미 있거나 생성할 수 없습니다.');
                    $written[] = $file;
                    $bytes = fwrite($handle, $change);
                    fclose($handle);
                } else {
                    $written[] = $file;
                    $bytes = file_put_contents($file, $change, LOCK_EX);
                }
                if ($bytes !== strlen($change)) {
                    throw new RuntimeException('설정 파일을 저장할 수 없습니다.');
                }
            }
            $result = $this->reload();
            if (empty($result['success'])) {
                $details = $result['verify_output'] ?? $result['output'] ?? '';
                throw new RuntimeException($result['message'] . ($details === '' ? '' : ' ' . $this->extractErrorMessage($details)));
            }
        } catch (Throwable $e) {
            $error = $e->getMessage();
        }

        if ($error !== '') {
            $restored = true;
            foreach (array_reverse($written) as $file) {
                $original = $originals[$file];
                $restored = ($original === null ? unlink($file) : file_put_contents($file, $original, LOCK_EX) === strlen($original)) && $restored;
            }
            return ['success' => false, 'message' => $error . ($restored ? ' 기존 설정을 복원했습니다.' : ' 일부 설정을 복원하지 못했습니다. Nagios 설정을 확인해 주세요.')];
        }

        return ['success' => true, 'message' => $message];
    }

    /**
     * 서비스 삭제 — 호스트 cfg 파일에서 해당 service 블록 제거
     */
    public function deleteService(string $hostName, string $serviceDesc): array {
        if ($hostName === '' || $serviceDesc === '') {
            return ['success' => false, 'message' => '호스트명 또는 서비스 설명이 비어 있습니다.'];
        }

        $hostFile = $this->findHostCfgFile($hostName);
        if (!$hostFile) {
            return ['success' => false, 'message' => "호스트 '{$hostName}'의 cfg 파일을 찾을 수 없습니다."];
        }

        $content = file_get_contents($hostFile);
        $pattern = '/\n?define\s+service\s*\{[^}]*host_name\s+' . preg_quote($hostName, '/') . '[^}]*service_description\s+' . preg_quote($serviceDesc, '/') . '\s[^}]*\}/s';

        if (!preg_match($pattern, $content)) {
            return ['success' => false, 'message' => "서비스 '{$serviceDesc}'를 찾을 수 없습니다."];
        }

        $newContent = preg_replace($pattern, '', $content);
        $backupFile = $hostFile . '.tmp_bak';
        @copy($hostFile, $backupFile);
        file_put_contents($hostFile, $newContent);

        $verify = $this->verify();
        if (!$verify['valid']) {
            if (file_exists($backupFile)) {
                copy($backupFile, $hostFile);
                @unlink($backupFile);
            }
            return [
                'success' => false,
                'message' => '삭제 후 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => "서비스 '{$serviceDesc}' (호스트: {$hostName})가 성공적으로 삭제되었습니다."
        ];
    }

    /**
     * 특정 호스트의 서비스 목록을 cfg 파일에서 파싱하여 반환
     */
    public function getServicesForHost(string $hostName): array {
        $hostFile = $this->findHostCfgFile($hostName);
        if (!$hostFile) {
            return ['success' => false, 'message' => "호스트 cfg 파일을 찾을 수 없습니다.", 'services' => []];
        }

        $content  = file_get_contents($hostFile);
        $services = [];
        preg_match_all('/^[ 	]*define\s+service\s*\{([^}]+)\}/m', $content, $matches);

        foreach ($matches[1] as $block) {
            $svc = [];
            foreach (explode("\n", $block) as $line) {
                $line = trim($line);
                if ($line === '' || $line[0] === '#') continue;
                $parts = preg_split('/\s+/', $line, 2);
                if (count($parts) === 2) {
                    $svc[$parts[0]] = trim($parts[1]);
                    if (in_array($parts[0], ['check_interval', 'normal_check_interval', 'check_command', 'service_description'], true)) {
                        $key = $parts[0] === 'normal_check_interval' ? 'check_interval' : $parts[0];
                        $svc[$key] = trim(preg_split('/[;#]/', $parts[1], 2)[0]);
                    }
                }
            }
            if (!empty($svc['service_description'])) {
                $services[] = $svc;
            }
        }

        return ['success' => true, 'services' => $services, 'file' => $hostFile];
    }

    private function extractErrorMessage(string $output): string {
        $lines = explode("\n", $output);
        $errors = [];
        foreach ($lines as $line) {
            if (stripos($line, 'Error:') !== false || stripos($line, 'Warning:') !== false) {
                $errors[] = trim($line);
            }
        }
        return !empty($errors) ? implode('; ', array_slice($errors, 0, 3)) : 'Nagios 설정 오류 발생';
    }

    public function getTimeperiodsConfig(): array {
        if (!file_exists($this->timeperiodsFile)) {
            return [];
        }

        $content = file_get_contents($this->timeperiodsFile);
        $timeperiods = [];

        if (preg_match_all("/define\s+timeperiod\s*\{([^}]+)\}/is", $content, $matches)) {
            foreach ($matches[1] as $block) {
                $lines = explode("\n", $block);
                $tp = [
                    'timeperiod_name' => '',
                    'alias' => '',
                    'days' => [],
                    'custom_directives' => []
                ];
                $dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

                foreach ($lines as $line) {
                    $clean = trim(preg_replace('/;.*$/', '', $line));
                    if ($clean === '') continue;

                    $parts = preg_split('/\s+/', $clean, 2);
                    if (count($parts) >= 2) {
                        $key = strtolower(trim($parts[0]));
                        $val = trim($parts[1]);

                        if ($key === 'timeperiod_name') {
                            $tp['timeperiod_name'] = $val;
                        } elseif ($key === 'alias') {
                            $tp['alias'] = $val;
                        } elseif (in_array($key, $dayKeys, true)) {
                            $tp['days'][$key] = $val;
                        } else {
                            $tp['custom_directives'][$key] = $val;
                        }
                    }
                }

                if (!empty($tp['timeperiod_name'])) {
                    $timeperiods[$tp['timeperiod_name']] = $tp;
                }
            }
        }

        return $timeperiods;
    }

    public function saveTimeperiod(array $data, bool $isEdit = false): array {
        $name = trim($data['timeperiod_name'] ?? '');
        $alias = trim($data['alias'] ?? $name);

        if ($name === '') {
            return ['success' => false, 'message' => 'Timeperiod 이름을 입력해주세요.'];
        }

        $backupFile = $this->timeperiodsFile . '.tmp_bak';
        @copy($this->timeperiodsFile, $backupFile);

        $content = file_exists($this->timeperiodsFile) ? file_get_contents($this->timeperiodsFile) : '';

        // Build definition block
        $block = "define timeperiod{\n";
        $block .= "        timeperiod_name " . $name . "\n";
        $block .= "        alias           " . $alias . "\n";

        $dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        $days = $data['days'] ?? [];
        foreach ($dayKeys as $day) {
            if (!empty($days[$day])) {
                $block .= sprintf("        %-15s %s\n", $day, trim($days[$day]));
            }
        }

        if (!empty($data['custom_directives']) && is_array($data['custom_directives'])) {
            foreach ($data['custom_directives'] as $k => $v) {
                if (trim($k) !== '' && trim($v) !== '') {
                    $block .= sprintf("        %-15s %s\n", trim($k), trim($v));
                }
            }
        }
        $block .= "        }\n";

        $pattern = "/define\s+timeperiod\s*\{[^}]*timeperiod_name\s+" . preg_quote($name, '/') . "\\b[^}]*\}\\s*/is";

        if ($isEdit) {
            if (preg_match($pattern, $content)) {
                $content = preg_replace($pattern, $block . "\n", $content, 1);
            } else {
                $content .= "\n" . $block;
            }
        } else {
            if (preg_match($pattern, $content)) {
                @unlink($backupFile);
                return ['success' => false, 'message' => "이미 존재하는 Timeperiod 이름입니다: {$name}"];
            }
            $content .= "\n" . $block;
        }

        file_put_contents($this->timeperiodsFile, $content);

        $verify = $this->verify();
        if (!$verify['valid']) {
            @copy($backupFile, $this->timeperiodsFile);
            @unlink($backupFile);
            return [
                'success' => false,
                'message' => '설정 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => "Timeperiod '{$name}' 설정이 성공적으로 저장 및 반영되었습니다."
        ];
    }

    public function deleteTimeperiod(string $name): array {
        if ($name === '') {
            return ['success' => false, 'message' => '삭제할 Timeperiod 이름을 지정해주세요.'];
        }

        if (in_array($name, ['24x7', 'workhours', 'none'], true)) {
            return ['success' => false, 'message' => "기본 시스템 Timeperiod ({$name})는 삭제할 수 없습니다."];
        }

        $backupFile = $this->timeperiodsFile . '.tmp_bak';
        @copy($this->timeperiodsFile, $backupFile);

        $content = file_exists($this->timeperiodsFile) ? file_get_contents($this->timeperiodsFile) : '';
        $pattern = "/define\s+timeperiod\s*\{[^}]*timeperiod_name\s+" . preg_quote($name, '/') . "\\b[^}]*\}\\s*/is";

        if (!preg_match($pattern, $content)) {
            @unlink($backupFile);
            return ['success' => false, 'message' => '존재하지 않는 Timeperiod입니다.'];
        }

        $content = preg_replace($pattern, '', $content, 1);
        file_put_contents($this->timeperiodsFile, $content);

        $verify = $this->verify();
        if (!$verify['valid']) {
            @copy($backupFile, $this->timeperiodsFile);
            @unlink($backupFile);
            return [
                'success' => false,
                'message' => 'Timeperiod 삭제 후 검증 실패(다른 호스트나 서비스에서 참조 중일 수 있습니다): ' . $this->extractErrorMessage($verify['output'])
            ];
        }

        @unlink($backupFile);
        $this->reload();

        return [
            'success' => true,
            'message' => "Timeperiod '{$name}'가 성공적으로 삭제되었습니다."
        ];
    }

    private function parseCheckIntervals(array $data): ?array {
        $intervals = [];
        foreach (['check_interval', 'retry_interval'] as $key) {
            $value = $data[$key] ?? '';
            if ($value === '') continue;
            if (!is_numeric($value) || !is_finite((float) $value) || (float) $value <= 0) return null;
            $intervals[$key] = (string) (float) $value;
        }
        return $intervals;
    }

    public function applyHostgroupIntervals(string $name, array $data, bool $applyServices): array {
        $intervals = $this->parseCheckIntervals($data);
        if (!$intervals) return ['success' => false, 'message' => '적용할 주기를 0보다 큰 숫자로 입력해 주세요.'];
        $lock = fopen($this->nagiosCfg, 'r');
        if (!$lock || !flock($lock, LOCK_EX)) {
            if ($lock) fclose($lock);
            return ['success' => false, 'message' => '설정 잠금을 얻지 못했습니다.'];
        }

        try {
            $group = $this->getHostgroupsConfig()[$name] ?? null;
            $members = array_fill_keys($group['members_list'] ?? [], true);
            if (!$members) return ['success' => false, 'message' => '그룹에 저장된 소속 호스트가 없습니다.'];

            $config = file_get_contents($this->nagiosCfg);
            if ($config === false) return ['success' => false, 'message' => 'Nagios 설정 목록을 읽을 수 없습니다.'];
            preg_match_all('/^[ \t]*cfg_(file|dir)[ \t]*=[ \t]*([^\r\n]+)$/m', $config, $sources, PREG_SET_ORDER);
            $files = [];
            foreach ($sources as [, $type, $sourcePath]) {
                $sourcePath = trim($sourcePath);
                if ($type === 'file') {
                    $files[realpath($sourcePath) ?: $sourcePath] = true;
                    continue;
                }
                if (!is_dir($sourcePath)) continue;
                $directory = new RecursiveDirectoryIterator($sourcePath, FilesystemIterator::SKIP_DOTS);
                foreach (new RecursiveIteratorIterator($directory) as $entry) {
                    if ($entry->isFile() && $entry->getExtension() === 'cfg') {
                        $files[$entry->getRealPath() ?: $entry->getPathname()] = true;
                    }
                }
            }
            $originals = $changes = $found = [];
            $serviceCount = 0;
            foreach (array_keys($files) as $file) {
                if (!is_readable($file)) continue;
                $source = file_get_contents($file);
                if ($source === false) continue;
                $updated = preg_replace_callback('/^[ 	]*define[ 	]+(host|service)\s*\{([^}]+)\}/m', static function (array $object) use ($members, $applyServices, $intervals, &$found, &$serviceCount): string {
                    if ($object[1] === 'service' && !$applyServices) return $object[0];
                    if (!preg_match('/^[ 	]*host_name[ 	]+([^
;#]+)/m', $object[2], $match)) return $object[0];
                    $host = trim($match[1]);
                    if (!isset($members[$host])) return $object[0];
                    if (preg_match('/^[ 	]*register[ 	]+0(?:[ 	;#]|
?$)/m', $object[2])) return $object[0];
                    if ($object[1] === 'host') $found[$host] = true;
                    else $serviceCount++;

                    $block = $object[0];
                    foreach ($intervals as $key => $value) {
                        $directive = $key === 'check_interval' ? '(?:normal_)?check_interval' : '(?:retry_interval|retry_check_interval)';
                        $pattern = '/^([ 	]*' . $directive . '[ 	]+)[^ 	
;#]+/m';
                        if (preg_match($pattern, $block)) {
                            $block = preg_replace_callback($pattern, static function (array $line) use ($value): string {
                                return $line[1] . $value;
                            }, $block);
                        } else {
                            $block = rtrim(substr($block, 0, -1)) . "
        {$key}   {$value}
}";
                        }
                    }
                    return $block;
                }, $source);
                if ($updated === null) return ['success' => false, 'message' => '설정 파일을 처리하지 못했습니다.'];
                if ($updated !== $source) {
                    $originals[$file] = $source;
                    $changes[$file] = $updated;
                }
            }

            $missing = array_diff_key($members, $found);
            if ($missing) return ['success' => false, 'message' => '호스트 설정 파일을 찾을 수 없습니다: ' . implode(', ', array_keys($missing))];
            $hostCount = count($found);
            if (!$changes) return ['success' => true, 'message' => '선택한 주기가 이미 설정되어 있습니다.', 'updated_hosts' => 0, 'updated_services' => 0];
            $message = "호스트 {$hostCount}대" . ($applyServices ? ", 개별 서비스 {$serviceCount}개" : '') . '에 점검 주기를 적용했습니다.';
            return $this->commitStagedConfig($originals, $changes, $message)
                + ['updated_hosts' => $hostCount, 'updated_services' => $serviceCount];
        } finally {
            fclose($lock);
        }
    }

    public function applyHostgroupTimeperiod(string $hostgroupName, string $checkPeriod, string $notificationPeriod, bool $applyServices = true): array {
        $groups = $this->getHostgroupsConfig();
        if (!isset($groups[$hostgroupName])) {
            return ['success' => false, 'message' => "존재하지 않는 호스트그룹입니다: {$hostgroupName}"];
        }

        $members = $groups[$hostgroupName]['members_list'] ?? [];
        if (empty($members)) {
            return ['success' => false, 'message' => "호스트그룹 '{$hostgroupName}'에 소속된 호스트가 없습니다."];
        }

        $timeperiods = $this->getTimeperiodsConfig();
        if ($checkPeriod !== '' && !isset($timeperiods[$checkPeriod])) {
            return ['success' => false, 'message' => "존재하지 않는 점검 주기(Timeperiod)입니다: {$checkPeriod}"];
        }
        if ($notificationPeriod !== '' && !isset($timeperiods[$notificationPeriod])) {
            return ['success' => false, 'message' => "존재하지 않는 알림 주기(Timeperiod)입니다: {$notificationPeriod}"];
        }

        $modifiedFiles = [];
        $backups = [];
        $updatedHosts = 0;

        $cfgFiles = glob('/etc/nagios/objects/Monitor/*.cfg');
        $subCfgFiles = glob('/etc/nagios/objects/Monitor/*/*.cfg');
        $allFiles = array_merge($cfgFiles ?: [], $subCfgFiles ?: []);

        foreach ($members as $hostName) {
            foreach ($allFiles as $file) {
                if (!is_file($file) || !is_readable($file)) continue;
                $content = file_get_contents($file);
                if (strpos($content, $hostName) === false) continue;

                $hostPattern = "/(define\s+host\s*\{[^}]*host_name\s+" . preg_quote($hostName, '/') . "\\b)([^}]*)(\})/is";
                if (preg_match($hostPattern, $content)) {
                    if (!isset($backups[$file])) {
                        $backups[$file] = $file . '.tmp_bak';
                        @copy($file, $backups[$file]);
                    }

                    $content = preg_replace_callback($hostPattern, function($m) use ($checkPeriod, $notificationPeriod) {
                        $head = $m[1];
                        $body = $m[2];
                        $tail = $m[3];

                        if ($checkPeriod !== '') {
                            if (preg_match("/\bcheck_period\s+[^\n;]+/i", $body)) {
                                $body = preg_replace("/\bcheck_period\s+[^\n;]+/i", "check_period            " . $checkPeriod, $body);
                            } else {
                                $body .= "\n        check_period            " . $checkPeriod;
                            }
                        }
                        if ($notificationPeriod !== '') {
                            if (preg_match("/\bnotification_period\s+[^\n;]+/i", $body)) {
                                $body = preg_replace("/\bnotification_period\s+[^\n;]+/i", "notification_period     " . $notificationPeriod, $body);
                            } else {
                                $body .= "\n        notification_period     " . $notificationPeriod;
                            }
                        }
                        return $head . $body . "\n" . $tail;
                    }, $content);

                    if ($applyServices) {
                        $svcPattern = "/(define\s+service\s*\{[^}]*host_name\s+" . preg_quote($hostName, '/') . "\\b)([^}]*)(\})/is";
                        $content = preg_replace_callback($svcPattern, function($m) use ($checkPeriod, $notificationPeriod) {
                            $head = $m[1];
                            $body = $m[2];
                            $tail = $m[3];

                            if ($checkPeriod !== '') {
                                if (preg_match("/\bcheck_period\s+[^\n;]+/i", $body)) {
                                    $body = preg_replace("/\bcheck_period\s+[^\n;]+/i", "check_period            " . $checkPeriod, $body);
                                } else {
                                    $body .= "\n        check_period            " . $checkPeriod;
                                }
                            }
                            if ($notificationPeriod !== '') {
                                if (preg_match("/\bnotification_period\s+[^\n;]+/i", $body)) {
                                    $body = preg_replace("/\bnotification_period\s+[^\n;]+/i", "notification_period     " . $notificationPeriod, $body);
                                } else {
                                    $body .= "\n        notification_period     " . $notificationPeriod;
                                }
                            }
                            return $head . $body . "\n" . $tail;
                        }, $content);
                    }

                    file_put_contents($file, $content);
                    $modifiedFiles[$file] = true;
                    $updatedHosts++;
                    break;
                }
            }
        }

        if (empty($modifiedFiles)) {
            return ['success' => false, 'message' => '호스트 정의 파일을 찾을 수 없어 변경사항을 적용하지 못했습니다.'];
        }

        $verify = $this->verify();
        if (!$verify['valid']) {
            foreach ($backups as $origFile => $bakFile) {
                @copy($bakFile, $origFile);
                @unlink($bakFile);
            }
            return [
                'success' => false,
                'message' => 'Timeperiod 적용 후 Nagios 검증 실패: ' . $this->extractErrorMessage($verify['output']),
                'verify_output' => $verify['output']
            ];
        }

        $reload = $this->reload();
        if (empty($reload['success'])) {
            $restored = true;
            foreach ($backups as $file => $backup) {
                if (copy($backup, $file)) @unlink($backup);
                else $restored = false;
            }
            return ['success' => false, 'message' => ($reload['message'] ?? 'Nagios 리로드 실패')
                . ($restored ? ' 기존 설정을 복원했습니다.' : ' 일부 파일을 복원하지 못했습니다.')];
        }

        foreach ($backups as $bakFile) {
            @unlink($bakFile);
        }

        return [
            'success' => true,
            'message' => "호스트그룹 '{$hostgroupName}' 소속 {$updatedHosts}대 호스트(및 서비스)에 Timeperiod가 성공적으로 적용되었습니다.",
            'updated_hosts' => $updatedHosts
        ];
    }
}
