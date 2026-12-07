#!/bin/sh
set -eu
mode=$1
php_bin=${NOTIFY_PHP:-/usr/bin/php}
notify_dir=/etc/nagios/viewnagios-notifications

case "$mode" in
  send-email|send-telegram|capture-email|capture-telegram) ;;
  *) exit 64 ;;
esac
set -- "$php_bin"
if [ -n "${NOTIFY_SQLITE_EXTENSION:-}" ]; then
    set -- "$@" -d "extension=$NOTIFY_SQLITE_EXTENSION"
fi
set -- "$@" "$notify_dir/notify.php" "$mode"
if [ "$mode" = send-email ] && [ -n "${NOTIFY_EMAIL_RECIPIENT:-}" ]; then
    set -- "$@" "$NOTIFY_EMAIL_RECIPIENT"
fi

while :; do
    if "$@"; then
        sleep 1
    else
        sleep 5
    fi
done
