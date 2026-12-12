# 预下载 Ryzen AI 官方权重。
#
# 工作台用 GenAI-SD 的 Python 环境调用这个脚本，把 Hugging Face 仓库完整同步到
# 工作台的权重缓存目录；任务结束后由 Node 端按缓存元数据校验完整性。

import sys

from huggingface_hub import snapshot_download


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: ryzenai_download.py <repo_id> <target_dir>")
    snapshot_download(repo_id=sys.argv[1], local_dir=sys.argv[2])


if __name__ == "__main__":
    main()
