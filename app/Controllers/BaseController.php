<?php

class BaseController {
    protected NagiosParser $parser;
    protected NagiosCommand $commander;
    protected NagiosConfig $configMgr;
    protected NagiosLog $logReader;
    protected NagiosAudit $audit;
    protected NagiosAvailability $availability;
    protected Request $request;

    public function __construct(Request $request) {
        $this->request = $request;
        $this->parser = new NagiosParser();
        $this->commander = new NagiosCommand();
        $this->configMgr = new NagiosConfig(pathSettingsFile: VIEWNAGIOS_ROOT . '/data/nagios-paths.json');
        $this->configMgr->loadPathSettings();
        $this->logReader = new NagiosLog();
        $this->audit = new NagiosAudit();
        $this->availability = new NagiosAvailability($this->parser, $this->logReader);
    }

    protected function json(array $data, int $statusCode = 200): void {
        Response::json($data, $statusCode);
    }

    protected function success(array $data = [], string $message = ''): void {
        Response::success($data, $message);
    }

    protected function error(string $message, int $statusCode = 400, array $extra = []): void {
        Response::error($message, $statusCode, $extra);
    }
}
