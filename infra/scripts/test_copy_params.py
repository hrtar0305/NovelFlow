import io
import json
import unittest
from unittest import mock
from contextlib import redirect_stdout, redirect_stderr

from botocore.exceptions import ClientError

import copy_params

SECRET = "TOPSECRET-VALUE"


def err(code):
    return ClientError({"Error": {"Code": code, "Message": SECRET}}, "op")


class FakeSSM:
    def __init__(self, source=None, existing=()):
        self.source = source if source is not None else {}
        self.existing = set(existing)
        self.types = {}
        self.puts = []

    def get_parameter(self, Name, WithDecryption=False):
        if Name not in self.source:
            raise err("ParameterNotFound")
        return {"Parameter": {"Value": self.source[Name], "Type": self.types.get(Name, "SecureString")}}

    def describe_parameters(self, ParameterFilters):
        name = ParameterFilters[0]["Values"][0]
        return {"Parameters": [{"Name": name}] if name in self.existing else []}

    def put_parameter(self, **kw):
        self.puts.append(kw)


class FakeLambda:
    def __init__(self, envs):
        self.envs = envs

    def get_function_configuration(self, FunctionName):
        if FunctionName not in self.envs:
            raise err("ResourceNotFoundException")
        return {"Environment": {"Variables": self.envs[FunctionName]}}


class FakeSNS:
    def __init__(self, email=None):
        self.email = email

    def get_paginator(self, name):
        outer = self

        class P:
            def paginate(self, **kw):
                if name == "list_topics":
                    yield {"Topics": [{"TopicArn": "arn:aws:sns:ap-northeast-2:1:other"},
                                      {"TopicArn": "arn:aws:sns:ap-northeast-2:1:np-trend-crawler-failure-notifications"}]}
                else:
                    subs = [{"Protocol": "email", "Endpoint": "pending@example.com",
                             "SubscriptionArn": "PendingConfirmation"}]
                    if outer.email:
                        subs.append({"Protocol": "email", "Endpoint": outer.email,
                                     "SubscriptionArn": "arn:aws:sns:ap-northeast-2:1:t:abc"})
                    yield {"Subscriptions": subs}
        return P()


def full_world():
    ssm_src = {s: SECRET for kind, s, t, ty in copy_params.COPIES if kind == "ssm"}
    envs = {
        "novelflow-discord-notify": {"DISCORD_WEBHOOK_URL": SECRET, "DISCORD_MENTION_USER_ID": SECRET + "1"},
        "np-trend-algolia-updater": {"ALGOLIA_ADMIN_API_KEY": SECRET},
        "np-trend-utils-lambda-warmer": {"API_KEY": SECRET},
        "np-trend-webapp-api": {"A_IDS_2025": SECRET, "B_IDS_2026": "", "OTHER": "x"},
    }
    return FakeSSM(ssm_src), FakeLambda(envs), FakeSNS("ops@example.com")


def puts_by_name(ssm):
    return {p["Name"]: p for p in ssm.puts}


class CopyParamsTest(unittest.TestCase):
    def test_dry_run_writes_nothing(self):
        ssm, lam, sns = full_world()
        lines = copy_params.run(ssm, lam, sns, None, False, True)
        self.assertEqual(ssm.puts, [])
        self.assertTrue(all(l.endswith("dry-run") for l in lines), lines)

    def test_existing_target_not_overwritten(self):
        ssm, lam, sns = full_world()
        ssm.existing = {"/readerboard/novelpia/id"}
        lines = copy_params.run(ssm, lam, sns, {"/readerboard/novelpia/id"}, False, False)
        self.assertEqual(lines, ["/readerboard/novelpia/id exists"])
        self.assertEqual(ssm.puts, [])
        lines = copy_params.run(ssm, lam, sns, {"/readerboard/novelpia/id"}, True, False)
        self.assertEqual(lines, ["/readerboard/novelpia/id copied"])
        self.assertEqual(len(ssm.puts), 1)
        self.assertTrue(ssm.puts[0]["Overwrite"])

    def test_values_never_in_output(self):
        ssm, lam, sns = full_world()
        out, e = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(e):
            lines = copy_params.run(ssm, lam, sns, None, False, False)
            copy_params.run(FakeSSM(), FakeLambda({}), FakeSNS(), None, False, False)
            lines += copy_params.run(ssm, lam, sns, None, False, True)
        blob = "\n".join(lines) + out.getvalue() + e.getvalue()
        self.assertNotIn("TOPSECRET", blob)
        self.assertNotIn("ops@example.com", blob)

    def test_pending_email_skipped(self):
        ssm, lam, _ = full_world()
        lines = copy_params.run(ssm, lam, FakeSNS(None), {"/readerboard/alerts/email"}, False, False)
        self.assertEqual(lines, ["/readerboard/alerts/email missing-source"])
        self.assertEqual(ssm.puts, [])

    def test_empty_single_value_is_missing(self):
        ssm, lam, sns = full_world()
        lam.envs["np-trend-utils-lambda-warmer"]["API_KEY"] = ""
        lines = copy_params.run(ssm, lam, sns, {"/readerboard/web/warmer-key"}, False, False)
        self.assertEqual(lines, ["/readerboard/web/warmer-key missing-source"])

    def test_other_exceptions_dont_abort_run(self):
        ssm, lam, sns = full_world()
        lam.envs["np-trend-webapp-api"]["A_IDS_2025"] = "9" * 5000
        lam.envs["np-trend-algolia-updater"] = None  # AttributeError on read
        lines = copy_params.run(ssm, lam, sns, None, False, False)
        self.assertEqual(len(lines), len(copy_params.COPIES))
        self.assertIn("/readerboard/web/award-ids error:TooLarge", lines)
        self.assertIn("/readerboard/algolia/admin-key error:AttributeError", lines)
        self.assertEqual(lines[-1], "/readerboard/alerts/email copied")
        self.assertNotIn("99999", "\n".join(lines))

    def test_source_type_passthrough(self):
        ssm, lam, sns = full_world()
        ssm.types["/NP-Trend/NOVELPIA_ID"] = "String"
        copy_params.run(ssm, lam, sns, {"/readerboard/novelpia/id"}, False, False)
        self.assertEqual(ssm.puts[0]["Type"], "String")

    def _main(self, world, argv):
        ssm, lam, sns = world
        out, e = io.StringIO(), io.StringIO()
        clients = {"ssm": ssm, "lambda": lam, "sns": sns}
        with mock.patch.object(copy_params.boto3, "client", lambda n, **kw: clients[n]), \
                redirect_stdout(out), redirect_stderr(e):
            try:
                code = copy_params.main(argv)
            except SystemExit as x:
                code = x.code
        return code, out.getvalue() + e.getvalue()

    def test_main_output_and_exit_code(self):
        code, text = self._main(full_world(), [])
        self.assertEqual(code, 0)
        self.assertIn("/readerboard/alerts/email copied", text)
        self.assertNotIn("TOPSECRET", text)
        self.assertNotIn("ops@example.com", text)
        code, text = self._main((FakeSSM(), FakeLambda({}), FakeSNS()), ["--dry-run"])
        self.assertEqual(code, 1)
        self.assertNotIn("TOPSECRET", text)

    def test_main_rejects_unknown_only(self):
        ssm, lam, sns = full_world()
        code, text = self._main((ssm, lam, sns), ["--only", "/nope"])
        self.assertEqual(code, 2)
        self.assertEqual(ssm.puts, [])

    def test_error_line_has_no_message(self):
        class Boom(FakeSSM):
            def get_parameter(self, **kw):
                raise err("AccessDeniedException")
        lines = copy_params.run(Boom(), FakeLambda({}), FakeSNS(), {"/readerboard/novelpia/id"}, False, False)
        self.assertEqual(lines, ["/readerboard/novelpia/id error:AccessDeniedException"])

    def test_missing_sources(self):
        lines = copy_params.run(FakeSSM(), FakeLambda({}), FakeSNS(), None, False, False)
        self.assertTrue(all(l.endswith("missing-source") for l in lines), lines)

    def test_award_ids_json_keeps_empty_vars(self):
        ssm, lam, sns = full_world()
        copy_params.run(ssm, lam, sns, {"/readerboard/web/award-ids"}, False, False)
        value = puts_by_name(ssm)["/readerboard/web/award-ids"]["Value"]
        self.assertEqual(json.loads(value), {"A_IDS_2025": SECRET, "B_IDS_2026": ""})
        self.assertEqual(value, json.dumps(json.loads(value), sort_keys=True, separators=(",", ":")))

    def test_award_ids_too_big(self):
        ssm, lam, sns = full_world()
        lam.envs["np-trend-webapp-api"]["A_IDS_2025"] = "9" * 5000
        lines = copy_params.run(ssm, lam, sns, {"/readerboard/web/award-ids"}, False, False)
        self.assertEqual(lines, ["/readerboard/web/award-ids error:TooLarge"])
        self.assertEqual(ssm.puts, [])

    def test_secure_types(self):
        ssm, lam, sns = full_world()
        copy_params.run(ssm, lam, sns, None, False, False)
        p = puts_by_name(ssm)
        for n in ("discord/webhook-url", "algolia/admin-key", "web/warmer-key"):
            self.assertEqual(p["/readerboard/" + n]["Type"], "SecureString", n)
        for n in ("alerts/email", "discord/mention-user-id", "web/award-ids"):
            self.assertEqual(p["/readerboard/" + n]["Type"], "String", n)
        self.assertEqual(p["/readerboard/alerts/email"]["Value"], "ops@example.com")

    def test_cookie_tier_preserved(self):
        ssm, lam, sns = full_world()
        copy_params.run(ssm, lam, sns, None, False, False)
        p = puts_by_name(ssm)
        self.assertEqual(p["/readerboard/daily/auth-cookies"]["Tier"], "Intelligent-Tiering")
        self.assertEqual(p["/readerboard/daily/auth-cookies"]["Type"], "SecureString")
        self.assertNotIn("Tier", p["/readerboard/novelpia/id"])

    def test_only_filters_by_target(self):
        ssm, lam, sns = full_world()
        lines = copy_params.run(ssm, lam, sns, {"/readerboard/novelpia/id"}, False, True)
        self.assertEqual(lines, ["/readerboard/novelpia/id dry-run"])


if __name__ == "__main__":
    unittest.main()
