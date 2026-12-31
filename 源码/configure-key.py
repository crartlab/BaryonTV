"""Save a personal provider credential to the current macOS user's keychain."""
import argparse
import ctypes
import getpass
import json
import re
import subprocess
import sys

# MiniMax uses the same service/account as the studio's narration client.
MINIMAX_SERVICE = "com.zhongzi-vibe-arthistory.minimax.cn"
MINIMAX_ACCOUNT = "api"


def save_password(key, service, account):
    security = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
    core = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    ptr, size, string = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p
    find = security.SecKeychainFindGenericPassword
    find.argtypes = [ptr, size, string, size, string, ptr, ptr, ctypes.POINTER(ptr)]
    add = security.SecKeychainAddGenericPassword
    add.argtypes = [ptr, size, string, size, string, size, string, ptr]
    replace = security.SecKeychainItemModifyAttributesAndData
    replace.argtypes = [ptr, ptr, size, string]
    core.CFRelease.argtypes = [ptr]
    service, account, value = service.encode(), account.encode(), key.encode()
    identity = (None, len(service), service, len(account), account)
    item = ptr()
    status = find(*identity, None, None, ctypes.byref(item))
    if status == -25300:  # errSecItemNotFound
        status = add(*identity, len(value), value, None)
        if status == 0:
            return
        if status == -25299:  # Another save created the item first.
            status = find(*identity, None, None, ctypes.byref(item))
    if status == 0:
        try:
            status = replace(item, None, len(value), value)
        finally:
            core.CFRelease(item)
    if status:
        raise SystemExit("无法保存到本机钥匙串")


def read_eva(claude=False):
    # Only the service's anonymous pipe receives the Keychain value.
    import os
    import stat
    if not (stat.S_ISFIFO(os.fstat(1).st_mode) or stat.S_ISSOCK(os.fstat(1).st_mode)):
        raise SystemExit("需要本机服务的管道")
    security = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
    service, account = (b"studio.zhongzi.eva.claude" if claude else b"studio.zhongzi.eva"), b"api"
    size, data = ctypes.c_uint32(), ctypes.c_void_p()
    status = security.SecKeychainFindGenericPassword(
        None, len(service), service, len(account), account, ctypes.byref(size), ctypes.byref(data), None)
    if status:
        raise SystemExit("无法读取 EVA 密钥")
    try:
        sys.stdout.buffer.write(ctypes.string_at(data, size.value))
    finally:
        security.SecKeychainItemFreeContent(None, data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=["grs", "minimax", "aliyun", "eva", "claude"], default="grs")
    parser.add_argument("--host", help="百炼业务空间 API Host")
    parser.add_argument("--stdin", action="store_true")
    parser.add_argument("--read-eva", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.read_eva:
        return read_eva(args.provider == "claude")
    label = {"claude":"EVA Claude", "eva":"EVA API", "minimax":"MiniMax", "grs":"GRS AI", "aliyun":"阿里云百炼"}[args.provider]
    key = (sys.stdin.read() if args.stdin else getpass.getpass(label+" Key（隐藏输入）: ")).strip()
    pattern = r"[A-Za-z0-9._~+/=-]{10,8192}" if args.provider in ("minimax","eva","claude") else r"[A-Za-z0-9_.-]{10,256}"
    if not re.fullmatch(pattern, key):
        raise SystemExit("密钥格式无效")
    if args.provider == "aliyun":
        if not args.host or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.(cn-beijing|ap-southeast-1|ap-northeast-1|eu-central-1|us-east-1|cn-hongkong)\.maas\.aliyuncs\.com", args.host):
            raise SystemExit("业务空间域名无效")
        save_password(json.dumps({"host":args.host,"key":key}), "studio.zhongzi.dashscope", "api")
    elif args.provider == "claude":
        save_password(key, "studio.zhongzi.eva.claude", "api")
    elif args.provider == "eva":
        save_password(key, "studio.zhongzi.eva", "api")
    elif args.provider == "minimax":
        save_password(key, MINIMAX_SERVICE, MINIMAX_ACCOUNT)
    else:
        command = 'add-generic-password -U -s "重子TV.GRS" -a local -w "' + key + '"\n'
        subprocess.run(["/usr/bin/security", "-i"], input=command, text=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        result = subprocess.run(["/usr/bin/security","find-generic-password","-s","重子TV.GRS","-a","local","-w"],capture_output=True)
        if result.stdout.decode().strip() != key:
            raise SystemExit("钥匙串写入失败")
    print(label+" 密钥已保存到登录钥匙串")


if __name__ == "__main__":
    main()
