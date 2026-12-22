# Farm installer protocol 1
set -eu
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
if [ "$(uname -s)" != Linux ] || [ "$(uname -m)" != aarch64 ]; then exit 68; fi
dir=$(mktemp -d /tmp/farm.XXXXXXXX)
trap 'rm -f "$dir/b.gz" "$dir/b"; rmdir "$dir"' EXIT HUP INT TERM
cat > "$dir/b.gz"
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
   if [ "$(id -u)" = 0 ]; then "$dir/b" '@OP@'
   elif sudo -n -v 2>/dev/null; then sudo -n -- "$dir/b" '@OP@'
   else exit 77
   fi ;;
 *) exit 64 ;;
esac
