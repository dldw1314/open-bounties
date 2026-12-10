"""Deploy and exercise the task board on StudioNet with independent callers."""

import json
from pathlib import Path
from uuid import uuid4

from genlayer_py import create_account, create_client
from genlayer_py.chains import studionet


ROOT = Path(__file__).parent
EVIDENCE = ROOT / "board-evidence.json"


def main():
    report = json.loads(EVIDENCE.read_text()) if EVIDENCE.exists() else {"network": "studionet"}
    publisher = create_client(chain=studionet, account=create_account())
    reviewer = create_client(chain=studionet, account=create_account())

    def save():
        EVIDENCE.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    def submit(phase, client, send):
        if phase not in report:
            tx = send()
            report[phase] = {"hash": tx}
            save()
            print(phase, tx, flush=True)
        receipt = client.wait_for_transaction_receipt(report[phase]["hash"], interval=3000, retries=50)
        lifecycle = receipt["lifecycle"]
        execution = receipt["txExecutionResultName"]
        report[phase].update(lifecycle=lifecycle, execution=execution)
        save()
        expected = "FINISHED_WITH_ERROR" if phase == "duplicate" else "FINISHED_WITH_RETURN"
        if lifecycle.get("outcome") != "accepted" or execution != expected:
            leader = (receipt.get("consensus_data") or {}).get("leader_receipt")
            raise RuntimeError(f"{phase}: {lifecycle} / {execution}; leader: {str(leader)[:1800]}")
        return receipt

    def fees(estimate):
        return {key: estimate[key] for key in ("distribution", "feeValue", "messageAllocations") if key in estimate}

    source = (ROOT / "contracts" / "task_board.py").read_bytes()
    deployment = submit("deploy", publisher, lambda: publisher.deploy_contract(
        code=source, args=[], fees=fees(publisher.estimate_transaction_fees()),
    ))
    address = deployment["data"]["contract_address"]
    report["contractAddress"] = address
    save()

    def write(phase, client, method, args):
        call = {"address": address, "function_name": method, "args": args}
        def send():
            estimate = client.estimate_transaction_fees() if phase == "duplicate" else client.estimate_transaction_fees_for_write(**call)
            return client.write_contract(**call, fees=fees(estimate))
        return submit(phase, client, send)

    def read(method, *args):
        return reviewer.read_contract(address=address, function_name=method, args=list(args))

    rule = ["microsoft/vscode", 351193, "main", "2026-12-10T00:00:00Z", "Screenshots & Tests", 15368]
    write("publishReviewed", publisher, "create_task", [*rule, 100])
    write("publishOpen", publisher, "create_task", [*rule, 50])
    tasks = read("list_tasks", 0, 12)
    assert {task["id"] for task in tasks["tasks"]} >= {1, 2}, tasks

    for phase, check in (("wrongCi", 148326848282), ("validCi", 148327904538), ("duplicate", 148327904538)):
        attempt = report.setdefault("attemptIds", {}).setdefault(phase, uuid4().hex)
        save()
        write(phase, reviewer, "verify_pr", [1, 352740, check, attempt])
        if phase != "duplicate":
            result = read("get_attempt", attempt)
            assert result["accepted"] == (phase == "validCi"), result
            assert result["checks"]["ci_passed"] == (phase == "validCi"), result
            report[phase]["result"] = result
            save()

    assert read("get_task", 1)["acceptance"]["author_id"] == 75954805
    assert read("get_task", 2)["acceptance"] is None
    print(f"Board verified at {address}", flush=True)


if __name__ == "__main__":
    main()
