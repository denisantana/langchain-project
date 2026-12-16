import argparse
import json
import os

import httpx
from dotenv import load_dotenv

load_dotenv()


def call_telegram(method: str, data: dict | None = None) -> dict:
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    if not token:
        raise SystemExit(
            "TELEGRAM_BOT_TOKEN is not configured in .env or the environment"
        )

    response = httpx.post(
        f"https://api.telegram.org/bot{token}/{method}",
        data=data or {},
        timeout=30,
    )
    try:
        result = response.json()
    except ValueError:
        result = {"ok": False, "description": "Telegram returned a non-JSON response"}

    if response.status_code >= 400 or not result.get("ok"):
        raise SystemExit(
            f"Telegram API {method} failed with HTTP {response.status_code}: "
            f"{json.dumps(result, indent=2)}"
        )
    return result


def set_webhook(args):
    if not args.url.startswith("https://"):
        raise SystemExit("Telegram webhooks require a public HTTPS URL")

    secret = os.getenv("TELEGRAM_WEBHOOK_SECRET")
    if not secret:
        raise SystemExit(
            "TELEGRAM_WEBHOOK_SECRET is not configured in .env or the environment"
        )

    return call_telegram(
        "setWebhook",
        {
            "url": args.url,
            "secret_token": secret,
            "drop_pending_updates": "true",
        },
    )


def webhook_info(args):
    return call_telegram("getWebhookInfo")


def delete_webhook(args):
    return call_telegram("deleteWebhook", {"drop_pending_updates": "true"})


def main():
    parser = argparse.ArgumentParser(description="Manage the Telegram webhook")
    subparsers = parser.add_subparsers(dest="action", required=True)

    set_parser = subparsers.add_parser("set", help="Configure the webhook")
    set_parser.add_argument("--url", required=True, help="Public HTTPS webhook URL")
    set_parser.set_defaults(func=set_webhook)

    info_parser = subparsers.add_parser("info", help="Show webhook status")
    info_parser.set_defaults(func=webhook_info)

    delete_parser = subparsers.add_parser("delete", help="Remove the webhook")
    delete_parser.set_defaults(func=delete_webhook)

    args = parser.parse_args()
    result = args.func(args)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
