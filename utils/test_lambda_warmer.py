"""lambda_warmer 점검 — `cd utils && python -m unittest test_lambda_warmer` (AWS · 네트워크 호출 없음)."""
import os
import sys
import unittest
from unittest import mock

os.environ.update({'API_ENDPOINT': 'https://example.invalid/ping', 'API_KEY_PARAM': '/readerboard/test/api-key'})
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.modules.setdefault('urllib3', mock.Mock())   # CI utils 작업은 의존성을 깔지 않는다(Lambda 런타임엔 botocore 와 함께 있음). 테스트는 W.http 를 바꿔 끼운다.
import lambda_warmer as W


def _fake_boto3(get_parameter):
    ssm = mock.Mock(get_parameter=get_parameter)
    return mock.patch.dict(sys.modules, {'boto3': mock.Mock(client=mock.Mock(return_value=ssm))})


class Warmer(unittest.TestCase):
    def setUp(self):
        W.api_key.cache_clear()

    def test_key_read_from_ssm_once(self):
        get = mock.Mock(return_value={'Parameter': {'Value': 'secret-key'}})
        with _fake_boto3(get), mock.patch.object(W, 'http') as http:
            http.request.return_value = mock.Mock(status=200)
            W.lambda_handler({}, None)
            W.lambda_handler({}, None)
        get.assert_called_once_with(Name='/readerboard/test/api-key', WithDecryption=True)
        self.assertEqual(http.request.call_args.kwargs['headers'], {'x-api-key': 'secret-key'})

    def test_missing_param_logs_and_returns_200(self):
        with _fake_boto3(mock.Mock(side_effect=RuntimeError('ParameterNotFound'))), \
                mock.patch.object(W, 'http') as http:
            r = W.lambda_handler({}, None)
        self.assertEqual(r['statusCode'], 200)
        http.request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
