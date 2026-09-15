"""Prepare reviewable Play disclosures from the Console's exported schema."""
import csv
import sys
from pathlib import Path

root = Path(__file__).parent
studio = sys.argv[1] if len(sys.argv) > 1 else "reformed"
if studio not in {"reformed", "riverflow"}:
    raise SystemExit("Choose reformed or riverflow")
with (root / "data-safety-template.csv").open(newline="") as handle:
    rows = list(csv.reader(handle))

# These describe the complete Android app, including optional payment SDKs,
# in-app provider checkout pages, and staff messaging/course-note workflows.
purposes = {
    "PSL_NAME": (False, ["APP_FUNCTIONALITY", "ACCOUNT_MANAGEMENT", "DEVELOPER_COMMUNICATIONS", "ADVERTISING"]),
    "PSL_EMAIL": (False, ["APP_FUNCTIONALITY", "ACCOUNT_MANAGEMENT", "DEVELOPER_COMMUNICATIONS", "ADVERTISING", "FRAUD_PREVENTION_SECURITY"]),
    "PSL_USER_ACCOUNT": (False, ["APP_FUNCTIONALITY", "ACCOUNT_MANAGEMENT", "FRAUD_PREVENTION_SECURITY"]),
    "PSL_PHONE": (True, ["APP_FUNCTIONALITY", "ACCOUNT_MANAGEMENT", "DEVELOPER_COMMUNICATIONS", "ADVERTISING"]),
    "PSL_ADDRESS": (True, ["APP_FUNCTIONALITY", "FRAUD_PREVENTION_SECURITY"]),
    "PSL_CREDIT_DEBIT_BANK_ACCOUNT_NUMBER": (True, ["APP_FUNCTIONALITY", "FRAUD_PREVENTION_SECURITY"]),
    "PSL_PURCHASE_HISTORY": (True, ["APP_FUNCTIONALITY", "ACCOUNT_MANAGEMENT", "FRAUD_PREVENTION_SECURITY"]),
    "PSL_APPROX_LOCATION": (True, ["FRAUD_PREVENTION_SECURITY"]),
    "PSL_EMAILS": (True, ["APP_FUNCTIONALITY", "DEVELOPER_COMMUNICATIONS"]),
    "PSL_SMS_CALL_LOG": (True, ["APP_FUNCTIONALITY", "DEVELOPER_COMMUNICATIONS"]),
    "PSL_OTHER_MESSAGES": (True, ["APP_FUNCTIONALITY", "DEVELOPER_COMMUNICATIONS"]),
    "PSL_FITNESS": (True, ["APP_FUNCTIONALITY"]),
    "PSL_USER_GENERATED_CONTENT": (True, ["APP_FUNCTIONALITY"]),
    "PSL_USER_INTERACTION": (True, ["APP_FUNCTIONALITY", "ANALYTICS", "FRAUD_PREVENTION_SECURITY"]),
    "PSL_PERFORMANCE_DIAGNOSTICS": (True, ["ANALYTICS"]),
    "PSL_DEVICE_ID": (False, ["APP_FUNCTIONALITY", "DEVELOPER_COMMUNICATIONS", "ANALYTICS", "FRAUD_PREVENTION_SECURITY"]),
}
shared = {
    "PSL_APPROX_LOCATION": {"FRAUD_PREVENTION_SECURITY"},
    "PSL_USER_INTERACTION": {"ANALYTICS", "FRAUD_PREVENTION_SECURITY"},
    "PSL_PERFORMANCE_DIAGNOSTICS": {"ANALYTICS"},
    "PSL_DEVICE_ID": {"ANALYTICS", "FRAUD_PREVENTION_SECURITY"},
}
# Current production routing was checked read-only on 2026-09-14.
# Reformed's active routes all use native Stripe. Riverflow has no active
# payment route and no enabled Vault tab; do not attribute optional Stripe
# checkout or course-note collection to Riverflow before those features exist.
if studio == "riverflow":
    for kind in ["PSL_ADDRESS", "PSL_CREDIT_DEBIT_BANK_ACCOUNT_NUMBER", "PSL_PURCHASE_HISTORY",
                 "PSL_APPROX_LOCATION", "PSL_PERFORMANCE_DIAGNOSTICS", "PSL_USER_GENERATED_CONTENT"]:
        purposes.pop(kind)
    purposes["PSL_USER_INTERACTION"] = (True, ["APP_FUNCTIONALITY"])
    purposes["PSL_DEVICE_ID"] = (False, ["APP_FUNCTIONALITY", "DEVELOPER_COMMUNICATIONS"])
    shared = {}
for row in rows[1:]:
    question, response = row[:2]
    value = ""
    if question in {"PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA", "PSL_DATA_COLLECTION_ENCRYPTED_IN_TRANSIT"}:
        value = "TRUE"
    elif question == "PSL_SUPPORTED_ACCOUNT_CREATION_METHODS" and response == "PSL_ACM_USER_ID_PASSWORD":
        value = "TRUE"
    elif question == "PSL_ACCOUNT_DELETION_URL":
        value = "https://www.thecurrent.app/data-deletion"
    elif question.startswith("PSL_DATA_TYPES_") and response in purposes:
        value = "TRUE"
    elif question.startswith("PSL_DATA_USAGE_RESPONSES:"):
        _, data_type, detail = question.split(":")
        if data_type in purposes:
            optional, uses = purposes[data_type]
            if detail == "PSL_DATA_USAGE_COLLECTION_AND_SHARING":
                if response == "PSL_DATA_USAGE_ONLY_COLLECTED" or (response == "PSL_DATA_USAGE_ONLY_SHARED" and data_type in shared):
                    value = "TRUE"
            elif detail == "PSL_DATA_USAGE_EPHEMERAL":
                value = "FALSE"
            elif detail == "DATA_USAGE_USER_CONTROL":
                expected = "OPTIONAL" if optional else "REQUIRED"
                if response == "PSL_DATA_USAGE_USER_CONTROL_" + expected:
                    value = "TRUE"
            elif detail == "DATA_USAGE_COLLECTION_PURPOSE" and response in {"PSL_" + use for use in uses}:
                value = "TRUE"
            elif detail == "DATA_USAGE_SHARING_PURPOSE" and data_type in shared and response in {"PSL_" + use for use in shared[data_type]}:
                value = "TRUE"
    row[2] = value

with (root / studio / "data-safety-reviewed.csv").open("w", newline="") as handle:
    csv.writer(handle).writerows(rows)
print(f"Prepared {studio}: {len(purposes)} collected data types for Console preview.")
