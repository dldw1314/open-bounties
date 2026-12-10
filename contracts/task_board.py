# v0.4.0
# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }

import json
import re
from datetime import datetime

import genlayer as gl
from genlayer.storage import TreeMap
from genlayer.types import u256


def github_object(path: str) -> dict:
    response = gl.nondet.web.get("https://api.github.com" + path)
    if response.status in (403, 429) or response.status >= 500:
        raise gl.vm.UserError("GitHub temporarily unavailable; retry later")
    if response.status != 200:
        raise gl.vm.UserError(f"GitHub evidence unavailable (HTTP {response.status})")
    return json.loads(response.body)


def utc_time(value: str) -> datetime:
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", value) is None:
        raise gl.vm.UserError("Use a UTC timestamp such as 2026-12-10T00:00:00Z")
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        raise gl.vm.UserError("Invalid UTC timestamp")


def collect_evidence(repository: str, issue_number: int, base_branch: str, deadline: str,
                     check_name: str, check_app_id: int, pr_id: int, run_id: int) -> str:
    prefix = f"/repos/{repository}"
    pr = github_object(f"{prefix}/pulls/{pr_id}")
    merged_at = pr.get("merged_at")
    merge_sha = pr.get("merge_commit_sha")
    base = pr["base"]
    # The task rule requires an explicit, standalone closing reference.
    local_reference = re.escape(f"#{issue_number}")
    full_reference = re.escape(f"{repository}#{issue_number}")
    issue_linked = re.search(
        rf"^[ \t]*(?:closes|fixes|resolves)[ \t]+(?:{local_reference}|{full_reference})[ \t]*\.?[ \t]*$",
        (pr.get("body") or "").replace("\r\n", "\n"), re.IGNORECASE | re.MULTILINE,
    ) is not None
    checks = {
        "target": base["repo"]["full_name"].lower() == repository and base["ref"] == base_branch,
        "issue_reference": issue_linked,
        "merged_in_time": bool(pr.get("merged") and merged_at and utc_time(merged_at) <= utc_time(deadline)),
        "ci_passed": False,
    }
    if checks["issue_reference"]:
        issue = github_object(f"{prefix}/issues/{issue_number}")
        checks["issue_reference"] = issue.get("number") == issue_number and "pull_request" not in issue

    if all(checks[key] for key in ("target", "issue_reference", "merged_in_time")):
        run = github_object(f"{prefix}/check-runs/{run_id}")
        checks["ci_passed"] = bool(
            merge_sha and run["id"] == run_id and run["head_sha"] == merge_sha
            and run["name"] == check_name and run["app"]["id"] == check_app_id
            and run["status"] == "completed" and run["conclusion"] == "success"
        )

    return json.dumps({
        "accepted": all(checks.values()),
        "checks": checks,
        "pr_number": pr_id,
        "author_id": pr["user"]["id"],
        "merged_at": merged_at,
        "merge_sha": merge_sha if pr.get("merged") else None,
        "check_run_id": run_id,
    }, sort_keys=True)


class PRTaskBoard(gl.contract.Contract):
    task_count: u256
    tasks: TreeMap[u256, str]
    attempts: TreeMap[str, str]

    def __init__(self):
        self.task_count = u256(0)

    @gl.public.view
    def list_tasks(self, offset: u256, limit: u256) -> dict:
        count = int(self.task_count)
        stop = max(0, count - int(offset))
        start = max(0, stop - min(int(limit), 12))
        return {"total": count, "tasks": [json.loads(self.tasks[u256(i)]) for i in range(stop, start, -1)]}

    @gl.public.view
    def get_task(self, task_id: u256) -> dict:
        if not task_id or task_id > self.task_count:
            raise gl.vm.UserError("Task not found")
        return json.loads(self.tasks[task_id])

    @gl.public.view
    def get_attempt(self, attempt_id: str) -> dict:
        return json.loads(self.attempts[attempt_id]) if attempt_id in self.attempts else {}

    @gl.public.write
    def create_task(self, repository: str, issue_number: u256, base_branch: str,
                    merge_deadline: str, check_name: str, check_app_id: u256,
                    reward_points: u256) -> u256:
        repository = repository.lower()
        if not re.fullmatch(r"[a-z0-9-]{1,39}/[a-z0-9_-][a-z0-9_.-]{0,99}", repository):
            raise gl.vm.UserError("Expected a GitHub owner/repository")
        if not issue_number or not check_app_id or not 1 <= reward_points <= 1000000:
            raise gl.vm.UserError("Invalid issue, CI app, or points")
        base_branch = base_branch.strip()
        check_name = check_name.strip()
        if not 1 <= len(base_branch) <= 128 or not 1 <= len(check_name) <= 128:
            raise gl.vm.UserError("Branch and CI check must contain 1 to 128 characters")
        utc_time(merge_deadline)
        issue_id = int(issue_number)

        def issue_title() -> str:
            issue = github_object(f"/repos/{repository}/issues/{issue_id}")
            if issue.get("number") != issue_id or "pull_request" in issue:
                raise gl.vm.UserError("A public GitHub issue is required")
            return issue["title"][:200]

        title = gl.eq_principle.strict_eq(issue_title)
        task_id = u256(self.task_count + 1)
        self.tasks[task_id] = json.dumps({
            "id": int(task_id), "title": title, "repository": repository,
            "issue_number": issue_id, "base_branch": base_branch, "merge_deadline": merge_deadline,
            "check_name": check_name, "check_app_id": int(check_app_id), "reward_points": int(reward_points),
            "publisher": str(gl.message.sender_address), "acceptance": None,
        }, sort_keys=True)
        self.task_count = task_id
        return task_id

    @gl.public.write
    def verify_pr(self, task_id: u256, pr_number: u256, check_run_id: u256, attempt_id: str) -> dict:
        if not re.fullmatch(r"[a-f0-9]{32}", attempt_id) or attempt_id in self.attempts:
            raise gl.vm.UserError("Invalid or reused attempt ID")
        if not pr_number or not check_run_id:
            raise gl.vm.UserError("PR number and CI check ID are required")
        task = self.get_task(task_id)
        if task["acceptance"]:
            raise gl.vm.UserError("Task already accepted")
        args = (task["repository"], task["issue_number"], task["base_branch"], task["merge_deadline"],
                task["check_name"], task["check_app_id"], int(pr_number), int(check_run_id))

        def evidence_for_task() -> str:
            return collect_evidence(*args)

        result = json.loads(gl.eq_principle.strict_eq(evidence_for_task))
        result["task_id"] = int(task_id)
        self.attempts[attempt_id] = json.dumps(result, sort_keys=True)
        if result["accepted"]:
            task["acceptance"] = result
            self.tasks[task_id] = json.dumps(task, sort_keys=True)
        return result
