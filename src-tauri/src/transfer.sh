# Farm installer protocol 2
set -eu
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
if [ "$(uname -s)" != Linux ] || [ "$(uname -m)" != aarch64 ]; then exit 68; fi
dir=$(mktemp -d /tmp/farm.XXXXXXXX)
trap 'rm -f "$dir/b.gz" "$dir/b"; rmdir "$dir"' EXIT HUP INT TERM
# Leave stdin open for a single sudo prompt. The client waits for both
# checksum confirmations and the prompt before sending any password bytes.
head -c '@SIZE@' > "$dir/b.gz"
printf 'checking\n'
printf '%s  %s\n' '@ARCHIVE@' "$dir/b.gz" | sha256sum -c - >/dev/null || exit 65
gzip -dc "$dir/b.gz" > "$dir/b" || exit 65
printf '%s  %s\n' '@IMAGE@' "$dir/b" | sha256sum -c - >/dev/null || exit 65
chmod 0700 "$dir/b"
printf 'verified\n'
case '@OP@' in
 probe) "$dir/b" probe ;;
 install|upgrade|repair|rollback|uninstall|recover|bind)
   printf 'applying\n'
   set --
   if [ -n '@PILOT@' ]; then set -- '--pilot=@PILOT@'; fi
   if [ "$(id -u)" = 0 ]; then "$dir/b" '@OP@' "$@" </dev/null
   elif [ ! -x /usr/bin/sudo ]; then exit 77
   elif [ '@AUTH@' = password ]; then
     /usr/bin/sudo -k -S -p '[farm-sudo]' -- "$dir/b" '@OP@' "$@"
   elif [ '@AUTH@' = noninteractive ]; then
     /usr/bin/sudo -k -n -- "$dir/b" '@OP@' "$@" </dev/null
   else exit 77
   fi ;;
 *) exit 64 ;;
esac
