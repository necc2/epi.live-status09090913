
import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path

from TikTokLive import TikTokLiveClient

ROOT = Path(__file__).resolve().parent
CREATORS_FILE = ROOT / "creators.json"
OUTPUT_DIR = ROOT / "dist"
OUTPUT_FILE = OUTPUT_DIR / "status.json"
HISTORY_FILE = ROOT / "history.json"

TIMEOUT_SECONDS = 25
DELAY_BETWEEN_CHECKS = 1.5
MAX_CREATORS = 50

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s"
)
log = logging.getLogger("ikioi")


def now_utc():
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )


def valid_username(value):
    return bool(re.fullmatch(r"[A-Za-z0-9._]+", value))


def load_creators():
    data = json.loads(
        CREATORS_FILE.read_text(encoding="utf-8")
    )

    entries = data.get("creators", [])

    if not isinstance(entries, list):
        raise ValueError("'creators' must be a list")

    if len(entries) > MAX_CREATORS:
        raise ValueError("登録数は最大50人です")

    cleaned = []
    seen_usernames = set()
    seen_member_ids = set()

    for item in entries:
        if not isinstance(item, dict):
            continue

        username = str(
            item.get("username", "")
        ).strip().lstrip("@")

        name = str(
            item.get("name") or username
        ).strip()

        member_id = str(
            item.get("member_id", "")
        ).strip()

        if not member_id:
            raise ValueError(
                f"固定IDがありません: @{username}"
            )

        if member_id in seen_member_ids:
            raise ValueError(
                f"固定IDが重複しています: {member_id}"
            )

        if not username or not valid_username(username):
            log.warning("不正なTikTok ID: %r", username)
            continue

        if username.lower() in seen_usernames:
            log.warning("重複ID: %s", username)
            continue

        previous = item.get("previous_usernames", [])

        if not isinstance(previous, list):
            raise ValueError(
                f"previous_usernamesの形式が不正です: {member_id}"
            )

        previous_usernames = []
        for old in previous:
            old = str(old).strip().lstrip("@")
            if old and valid_username(old):
                if old.lower() != username.lower():
                    if old.lower() not in [
                        x.lower() for x in previous_usernames
                    ]:
                        previous_usernames.append(old)

        seen_usernames.add(username.lower())
        seen_member_ids.add(member_id)

        cleaned.append({
            "member_id": member_id,
            "name": name or username,
            "username": username,
            "previous_usernames": previous_usernames
        })

    return cleaned


def load_history():
    if not HISTORY_FILE.exists():
        return {
            "updated_at": None,
            "creators": {}
        }

    try:
        data = json.loads(
            HISTORY_FILE.read_text(encoding="utf-8")
        )

        if not isinstance(data.get("creators"), dict):
            raise ValueError("履歴データの形式が不正です")

        return data

    except Exception as exc:
        raise RuntimeError(
            f"履歴ファイルを読み込めません: {exc}"
        )


def merge_records(records, creator):
    merged = {
        "member_id": creator["member_id"],
        "name": creator["name"],
        "active_session": None,
        "sessions": []
    }

    sessions = []
    active_sessions = []

    for record in records:
        if not isinstance(record, dict):
            continue

        sessions.extend(record.get("sessions", []))

        active = record.get("active_session")
        if isinstance(active, dict):
            active_sessions.append(active)

    # 同じ配信記録の重複を防ぐ
    unique_sessions = {}
    for session in sessions:
        if not isinstance(session, dict):
            continue

        key = (
            session.get("started_at"),
            session.get("ended_at")
        )
        unique_sessions[key] = session

    merged["sessions"] = sorted(
        unique_sessions.values(),
        key=lambda x: x.get("started_at", "")
    )

    # 複数の旧記録に配信中データがある場合は、
    # 開始時刻が最も新しいものを引き継ぐ
    if active_sessions:
        merged["active_session"] = max(
            active_sessions,
            key=lambda x: x.get("started_at", "")
        )

    return merged


def migrate_history(history, creators):
    old_records = history["creators"]
    new_records = dict(old_records)

    for creator in creators:
        member_id = creator["member_id"]

        aliases = [
            creator["username"],
            *creator["previous_usernames"]
        ]

        matching_keys = []

        if member_id in new_records:
            matching_keys.append(member_id)

        for key in list(new_records.keys()):
            if key == member_id:
                continue

            if key.lower() in {
                alias.lower() for alias in aliases
            }:
                matching_keys.append(key)

        records_to_merge = [
            new_records[key]
            for key in matching_keys
            if isinstance(new_records.get(key), dict)
        ]

        merged = merge_records(records_to_merge, creator)

        for key in matching_keys:
            new_records.pop(key, None)

        new_records[member_id] = merged

        log.info(
            "履歴を固定IDに統合: %s (%s)",
            member_id,
            creator["username"]
        )

    history["creators"] = new_records
    return history


def save_history(history):
    history["updated_at"] = now_utc()

    temp_file = HISTORY_FILE.with_suffix(".tmp")

    temp_file.write_text(
        json.dumps(
            history,
            ensure_ascii=False,
            indent=2
        ) + "\n",
        encoding="utf-8"
    )

    temp_file.replace(HISTORY_FILE)


def update_history(
    history,
    creator,
    status,
    checked_at,
    viewer_count=None
):
    member_id = creator["member_id"]
    username = creator["username"]

    record = history["creators"].setdefault(
        member_id,
        {
            "member_id": member_id,
            "name": creator["name"],
            "active_session": None,
            "sessions": []
        }
    )

    record["member_id"] = member_id
    record["name"] = creator["name"]

    if status == "LIVE":
        if record["active_session"] is None:
            record["active_session"] = {
                "started_at": checked_at,
                "viewer_samples": []
            }

            log.info(
                "配信開始を記録: @%s",
                username
            )

        active = record["active_session"]
        samples = active.setdefault("viewer_samples", [])

        if viewer_count is not None:
            samples.append({
                "checked_at": checked_at,
                "user_count": viewer_count
            })

    elif status == "OFFLINE":
        active = record["active_session"]

        if active is not None:
            started_at = datetime.fromisoformat(
                active["started_at"].replace("Z", "+00:00")
            )

            ended_at = datetime.fromisoformat(
                checked_at.replace("Z", "+00:00")
            )

            duration = max(
                0,
                int((ended_at - started_at).total_seconds())
            )

            record["sessions"].append({
                "started_at": active["started_at"],
                "ended_at": checked_at,
                "duration_seconds": duration,
                "viewer_samples": active.get("viewer_samples", [])
            })

            record["active_session"] = None

            log.info(
                "配信終了を記録: @%s（%d秒）",
                username,
                duration
            )

    # UNKNOWNの場合は履歴を変更しない


async def check_one(client, creator):
    username = creator["username"]

    try:
        is_live = await asyncio.wait_for(
            client.is_live(unique_id=username),
            timeout=TIMEOUT_SECONDS
        )

        if not is_live:
            return "OFFLINE", None

        viewer_count = None

        try:
            room = await asyncio.wait_for(
                client.web.fetch_room_info(unique_id=username),
                timeout=10
            )

            if isinstance(room, dict):
                value = room.get("user_count")
                if value is not None:
                    viewer_count = int(value)

        except Exception as exc:
            log.warning(
                "@%s の視聴者数取得失敗: %s: %s",
                username,
                type(exc).__name__,
                exc
            )

        return "LIVE", viewer_count

    except Exception as exc:
        log.warning(
            "@%s の確認失敗（UNKNOWN）: %s: %s",
            username,
            type(exc).__name__,
            exc
        )
        return "UNKNOWN", None


async def main():
    entries = load_creators()
    history = load_history()

    # 旧TikTok IDの履歴を固定IDに統合
    history = migrate_history(history, entries)

    results = []

    client = (
        TikTokLiveClient(
            unique_id=entries[0]["username"]
        )
        if entries else None
    )

    for index, creator in enumerate(entries):
        status, viewer_count = await check_one(client, creator)
        checked_at = now_utc()

        results.append({
            **creator,
            "status": status,
            "viewer_count": viewer_count,
            "checked_at": checked_at,
            "profile_url": (
                f"https://www.tiktok.com/"
                f"@{creator['username']}"
            )
        })

        update_history(
            history,
            creator,
            status,
            checked_at,
            viewer_count
        )

        log.info(
            "%s @%s (%s)",
            status,
            creator["username"],
            creator["member_id"]
        )

        if index < len(entries) - 1:
            await asyncio.sleep(
                DELAY_BETWEEN_CHECKS
            )

    payload = {
        "generated_at": now_utc(),
        "creators": results
    }

    OUTPUT_DIR.mkdir(
        parents=True,
        exist_ok=True
    )

    OUTPUT_FILE.write_text(
        json.dumps(
            payload,
            ensure_ascii=False,
            indent=2
        ) + "\n",
        encoding="utf-8"
    )

    save_history(history)

    log.info(
        "出力完了: %s（%d人）",
        OUTPUT_FILE,
        len(results)
    )

    log.info(
        "履歴保存完了: %s",
        HISTORY_FILE
    )


if __name__ == "__main__":
    asyncio.run(main())
