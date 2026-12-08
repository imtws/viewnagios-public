# ViewNagios

Nagios Core의 호스트와 서비스 상태를 조회하고 설정을 관리하는 웹 애플리케이션입니다. PHP와 JavaScript로 구성되어 있으며, 실행에 Node.js나 Composer가 필요하지 않습니다.

## 주요 기능

### 1. 대시보드
- 상단 달 아이콘으로 다크 모드를 전환할 수 있습니다. 테마 선택은 브라우저에 저장됩니다.
- 호스트그룹, 호스트, 서비스 상태와 Nagios 데몬의 가동 시간을 표시합니다.
- 알림 일정 달력에는 Timeperiods를 표시합니다. 다운타임 예약은 다운타임 & 메모 관리에서, 이력은 이벤트 로그에서 확인할 수 있습니다.
- **알림 일정** 달력은 날짜별 Timeperiods와 다운타임 건수를 구분해 표시합니다. 날짜를 선택하고 다운타임 목록을 펼치면 대상과 시간을 확인할 수 있습니다. 대상 링크를 누르면 해당 호스트나 서비스로 필터링된 목록이 열립니다.
- 미처리 장애 건수에는 HARD 장애만 포함합니다. 알림 또는 대상 자체의 능동 점검이 꺼졌거나, 다운타임·ACK·플래핑으로 처리된 항목은 제외합니다. 상위 호스트 장애로 알림이 억제된 서비스도 제외합니다.

### 2. 호스트그룹 오버뷰
- 그룹 카드에서 **그룹 정보 → 작업 버튼 → 상태 배지**를 확인할 수 있습니다. 장애 그룹은 왼쪽 빨간 선으로 표시합니다.
- 그룹명·별칭·메모를 클릭하면 그룹 자체가 선택됩니다. **소속 전체 선택**은 그룹에 속한 호스트·서비스를 한 번에 선택합니다.
- **상태 보기**로 들어가면 소속 호스트를 페이지당 40대씩 봅니다. 페이지를 이동해도 선택은 유지되며, 상단 버튼으로 그룹 목록에 돌아갈 수 있습니다.
- 호스트·호스트그룹·개별 서비스 설정은 우측 패널에서 편집합니다.

### 3. 전체 이슈 현황
- **세분화된 상태 탭 필터**: `미처리 장애`, `전체 장애`, `알람 비활성화`, `다운타임`, `장애 확인(ACK)`, `점검 비활성화(Check Off)`.
- **호스트 및 서비스 장애 분리 뷰**: 실시간 검색 및 호스트그룹/호스트/서비스 필터링.
- **장애 확인(ACK)**: 호스트 또는 서비스를 선택하고 하단 작업 바에서 실행합니다. 처리된 항목은 상태 배지로 표시합니다.

### 4. 하단 작업 바와 메모
- 호스트나 서비스를 선택하면 두 줄 작업 바에서 즉시 재점검, 메모 남기기, 다운타임 예약, 알림·점검 켜기와 끄기, 장애 확인, 사용자 지정 알림을 실행할 수 있습니다. 오버뷰와 서비스 목록에서는 해제할 다운타임이 있을 때 **다운타임 해제**가 표시됩니다.
- **설정** 메뉴에서 선택한 대상의 설정을 편집하거나 삭제합니다. 편집은 한 개를 선택했을 때 표시되고, 삭제는 여러 개를 선택해 실행할 수 있습니다. 호스트그룹 자체를 선택하면 가능한 설정 작업이 바로 표시됩니다. **선택 해제**는 작업 바 오른쪽에 있습니다.
- 오버뷰, 전체 이슈 현황, 호스트·서비스 목록에서 최신 메모를 점검 결과 아래에 표시합니다. 이전 메모가 있으면 **이전 메모 더보기**로 펼칠 수 있고, 메모의 휴지통을 누르면 삭제 확인창이 열립니다.
- **다운타임·메모 관리**에서도 행을 선택해 다운타임을 해제하거나 메모를 삭제할 수 있습니다. 작업 확인창은 대상 목록과 총 건수를 표시하며, 50개를 넘으면 처음 50개와 나머지 건수를 보여줍니다.

### 5. 설정 관리
- **새 호스트 등록**에서는 정상 점검 주기와 실패 후 재검사 주기를 설정할 수 있습니다. 비워두면 선택한 호스트 템플릿에서 상속하며, 화면에 확인 가능한 상속값을 표시합니다.
- **호스트그룹 편집**에서는 저장된 소속 호스트의 점검 주기와 재검사 주기를 일괄 변경할 수 있습니다. 비운 항목은 유지하며, 개별 등록 서비스까지 적용할지는 별도로 선택합니다.
- **서비스 편집**에서는 서비스별 정상 점검 주기를 설정할 수 있습니다. 입력값을 비우면 템플릿 주기를 상속합니다.
- **Timeperiods**에서 점검 및 알림 허용 시간대를 관리합니다. 설정 검증을 거쳐 Nagios에 반영되며, 일괄 주기 변경이나 선택 삭제가 실패하면 기존 파일을 복원합니다.
- **감사 로그**는 지원되는 설정 변경과 Nagios 명령 실행 이력을 기록합니다. 편집 패널이나 확인창을 열었거나 대상이 선택된 동안, 또는 설정 관리 탭을 보고 있는 동안에는 자동 갱신으로 본문이 다시 그려지지 않습니다.

### 6. 가용성 보고서 및 이벤트 로그
- 알람 통계는 Nagios 현재·보관 로그에서 호스트와 서비스의 장애 알림 순위, 일별·시간대별 추이를 집계합니다.
- 이벤트 로그는 최근 24시간, 최근 7일, 기간 지정으로 조회할 수 있습니다. 이전 이벤트를 보려면 웹 실행 계정에 보관 로그 읽기 권한이 필요합니다.
- 기간별(오늘, 어제, 최근 7일, 이번 달 등) 가용성(SLA %) 집계 리포트.
- Nagios 코어 실시간 이벤트 로그 조회 및 타입별(알림, 장애, Flapping 등) 필터링.

## 디렉터리 구조

```
/usr/share/nagios/html/viewnagios/
├── api.php                     # Single Entry Point for JSON API calls
├── index.php                   # Frontend SPA Entry Point
├── bootstrap.php               # Autoloader & Application Initialization
├── app/
│   ├── Controllers/            # MVC Controllers
│   │   ├── BaseController.php
│   │   ├── StatusController.php      # Tactical, Problems, Hosts, Services API
│   │   ├── HostController.php        # Host Details & Drawer Operations
│   │   ├── ServiceController.php     # Service Status & Checks API
│   │   ├── CommandController.php     # Nagios External Commands (ACK, DT, etc.)
│   │   ├── ConfigController.php      # Hostgroups, Timeperiods, Templates API
│   │   ├── AvailabilityController.php# SLA & Availability Reports
│   │   ├── LogController.php         # Event Logs
│   │   └── AuditController.php       # Audit Trail
│   ├── Models/                 # Core Data Parsers & Business Logic
│   │   ├── NagiosParser.php          # Fast status.dat & objects.cache Parser
│   │   ├── NagiosCommand.php         # nagios.cmd Command Writer
│   │   ├── NagiosConfig.php          # Object .cfg Parser, Validator & Reloader
│   │   ├── NagiosAvailability.php    # Availability Log Analyzer
│   │   ├── NagiosLog.php             # nagios.log Reader
│   │   └── NagiosAudit.php           # JSON-based Audit Logger
│   └── Views/                  # UI Templates
│       ├── layout.php                # Master Layout
│       └── partials/
│           ├── header.php            # Top Navigation Header
│           ├── sidebar.php           # Sidebar Menu
│           └── modals.php            # Floating Bar, Confirm & Config Modals
├── assets/
│   ├── css/
│   │   ├── modules/                  # CSS 모듈
│   │   │   ├── variables.css, base.css, layout.css, dashboard.css,
│   │   │   ├── hostgroups.css, tables.css, drawers.css, config.css
│   │   └── viewnagios.css            # Bundled Production CSS
│   └── js/
│       ├── modules/                  # Modular Vanilla JS
│       │   ├── core.js, ui.js, dashboard.js, hostgroups.js, hosts.js,
│       │   ├── services.js, issues.js, downtimes.js, logs.js,
│       │   ├── availability.js, config.js, drawer.js
│       └── viewnagios.js             # Bundled Production JS
└── data/                       # Dynamic cache & runtime data
```

## 요구 사항

- **OS**: Linux (Rocky Linux, RHEL, CentOS, AlmaLinux, Ubuntu, Debian 등)
- **Web Server**: Apache (`httpd`) 또는 Nginx + PHP-FPM
- **PHP**: PHP 8.0 이상
  - 필수 확장: `php-json`, `php-mbstring`
- **Nagios Core**: Nagios 3.x / 4.x
  - `status.dat`, `objects.cache`, `nagios.cmd` 접근 권한 필요

## 설치

### 1. 소스 배치
공개 저장소에서 소스를 복제합니다. 아래 명령은 예시 설치 경로를 사용합니다.

```bash
cd /usr/share/nagios/html
git clone https://github.com/imtws/viewnagios-public.git viewnagios
```

### 2. 디렉터리 및 파일 권한 설정
웹 프로세스가 감사 로그에 쓸 수 있도록 해당 파일에 ACL을 부여합니다. 새 설치에만 빈 파일을 생성하며 기존 감사 로그는 보존합니다. 아래 명령은 Apache 사용자가 `apache`인 환경 기준입니다.

```bash
cd /usr/share/nagios/html/viewnagios
if [ ! -e data/audit.json ]; then
    (umask 077; printf '[]\n' > data/audit.json)
fi
setfacl -m u:apache:rw- data/audit.json
```

설정 편집을 운영할 경우 웹 프로세스에 편집 대상으로 삼는 Nagios 객체 설정 파일과 필요한 디렉터리의 쓰기 권한을 부여합니다. 신규 모니터링 폴더를 등록할 때는 `nagios.cfg`에도 쓰기 권한이 필요합니다. 운영 명령을 실행하려면 웹 프로세스에 `nagios.cmd` 쓰기 권한을 부여합니다.

### 3. Sudoers 설정 (검증 및 리로드 권한)
웹 UI에서 설정 변경 시 `nagios -v` 문법 검증 및 서비스 리로드를 패스워드 없이 안전하게 실행할 수 있도록 sudoers 파일을 등록합니다:

`/etc/sudoers.d/nagios_viewnagios` 파일 생성:
```sudoers
apache ALL=(root) NOPASSWD: /usr/sbin/nagios -v /etc/nagios/nagios.cfg
apache ALL=(root) NOPASSWD: /usr/bin/systemctl reload nagios
apache ALL=(root) NOPASSWD: /usr/bin/systemctl restart nagios
```

파일 권한 적용:
```bash
chmod 440 /etc/sudoers.d/nagios_viewnagios
```

### 4. Apache 웹 서버 설정 확인
Apache의 Nagios 설정(`/etc/httpd/conf.d/nagios.conf`)에서 `viewnagios` 경로를 기존 Nagios 인증 설정으로 보호하고 `data` 디렉터리의 HTTP 접근을 차단합니다. 아래 예시는 기존 인증 설정에 추가하는 접근 제어입니다.

```apache
Alias /viewnagios "/usr/share/nagios/html/viewnagios"

<Directory "/usr/share/nagios/html/viewnagios">
    Options None
    AllowOverride None
    Require valid-user
</Directory>

<Directory "/usr/share/nagios/html/viewnagios/data">
    Require all denied
</Directory>
```

설정 후 웹 서버 재시작:
```bash
systemctl restart httpd
```

### 5. 브라우저 접속
웹 브라우저를 열고 다음 URL로 접속합니다:
```
http://<서버_IP_또는_도메인>/viewnagios/
```

## 유지보수 및 번들 갱신

ViewNagios는 모듈별 CSS와 JS를 각각 수정할 수 있으며, 배포용 단일 번들 파일로 간단히 병합할 수 있습니다.

### CSS 및 JS 번들 갱신
모듈 파일을 수정한 후 아래 명령어로 번들 파일을 최신화합니다:

```bash
# CSS 번들링
cat /usr/share/nagios/html/viewnagios/assets/css/modules/variables.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/base.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/layout.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/dashboard.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/hostgroups.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/tables.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/drawers.css \
    /usr/share/nagios/html/viewnagios/assets/css/modules/config.css \
    > /usr/share/nagios/html/viewnagios/assets/css/viewnagios.css

# JS 번들링
cat /usr/share/nagios/html/viewnagios/assets/js/modules/core.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/ui.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/dashboard.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/hostgroups.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/hosts.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/services.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/issues.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/downtimes.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/logs.js \
    assets/js/modules/alarmstats.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/availability.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/config.js \
    /usr/share/nagios/html/viewnagios/assets/js/modules/drawer.js \
    > /usr/share/nagios/html/viewnagios/assets/js/viewnagios.js
```

### 타 서버 배포용 패키징
```bash
cd /usr/share/nagios/html
tar -czf /tmp/viewnagios-$(date +%Y%m%d%H).tar.gz \
    viewnagios/{README.md,api.php,bootstrap.php,index.php,app,assets,classes,data/.htaccess}
```

## 버전
- ViewNagios 2.0.0

## Nagios 알림 워커

`notifications/`에는 Nagios 알림을 SQLite 큐에 저장하고 HTML 메일과 텔레그램으로 전달하는 PHP CLI 소스가 있습니다. 장애·복구·사용자 지정 알림은 기본 10초 구간 안에서 수신자와 호스트그룹별로 묶입니다.

1. `notifications/`의 PHP·HTML 파일과 `worker-loop.sh`를 웹에서 접근할 수 없는 `/etc/nagios/viewnagios-notifications/`에 설치합니다. PHP CLI 8.2와 `mbstring`, `pdo_sqlite`가 필요합니다.
2. `settings.example.json`을 `settings.json`으로 복사해 발신자를 설정합니다. 여러 호스트그룹에 속한 호스트는 업체 기준 그룹을 `customer_group_by_host`로 지정합니다. `state_dir`과 그 안의 `outbox`는 Nagios 실행 계정이 읽고 쓸 수 있게 설정합니다.
3. 텔레그램은 `telegram-settings.example.json`을 `telegram-settings.json`으로 복사해 고정 채팅방을 설정합니다. 봇 토큰은 같은 디렉터리의 `telegram-bot.token`에 한 줄로 저장하고 읽기 권한을 관리합니다.
4. `worker.env.example`을 `worker.env`로 복사해 서버의 PHP CLI 경로를 맞춥니다. 이메일과 텔레그램 워커는 `viewnagios-notify@.service`를 시스템에 설치해 `viewnagios-notify@send-email.service`와 `viewnagios-notify@send-telegram.service`로 시작합니다. 동일한 큐를 읽는 기존 발송 cron은 전환 시 정리합니다.
5. Nagios의 `enable_environment_macros=1`을 확인하고 기존 알림 커맨드에서 실행 계정에 맞는 PHP로 `notify.php enqueue email host`, `enqueue email service`, `enqueue telegram host`, `enqueue telegram service`를 호출합니다. 기존 커맨드 이름을 유지해 연락처 연결을 이어갈 수 있습니다. 설정 적용 전에 검증하고 샘플 알림의 실제 수신을 확인합니다.

발송 상태 화면을 사용하려면 서버에서 `install -d -o nagios -g nagios -m 0755 /var/lib/viewnagios-notifications`로 상태 기록 폴더를 만듭니다. 웹 프로세스에는 상태 파일을 읽을 권한만 필요합니다.

`capture-email`과 `capture-telegram`은 큐 결과를 로컬 파일로 저장하는 테스트 모드입니다. 발송 워커와 같은 운영 큐에서 함께 실행하면 캡처 모드가 먼저 이벤트를 처리할 수 있으므로 별도 큐에서 사용합니다.
