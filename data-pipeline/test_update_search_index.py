"""update_search_index 점검 — `cd data-pipeline && python -m unittest test_update_search_index` (AWS · 네트워크 호출 없음)."""
import os
import sys
import unittest
from unittest import mock

os.environ.update({'ALGOLIA_APP_ID': 'APP', 'ALGOLIA_ADMIN_KEY_PARAM': '/readerboard/test/algolia-key'})
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# CI data-pipeline 작업은 requirements.txt 의 패키지만 깐다(boto3 는 Lambda 런타임에 있음). 모듈 import 용 가짜.
sys.modules.setdefault('boto3', mock.Mock())
sys.modules.setdefault('algoliasearch', mock.Mock())
sys.modules.setdefault('algoliasearch.search', mock.Mock())
sys.modules.setdefault('algoliasearch.search.client', mock.Mock())
import update_search_index as U


def _fake_ssm(get_parameter):
    return mock.patch.object(U, 'boto3', mock.Mock(client=mock.Mock(return_value=mock.Mock(get_parameter=get_parameter))))


class AdminKey(unittest.TestCase):
    def setUp(self):
        U.algolia_client = None

    def test_admin_key_from_ssm(self):
        get = mock.Mock(return_value={'Parameter': {'Value': 'secret-key'}})
        with _fake_ssm(get), mock.patch.object(U, 'SearchClientSync') as client:
            U.lambda_handler({'Records': []}, None)
            U.lambda_handler({'Records': []}, None)   # 같은 컨테이너에서는 다시 읽지 않는다
        get.assert_called_once_with(Name='/readerboard/test/algolia-key', WithDecryption=True)
        client.assert_called_once_with('APP', 'secret-key')

    def test_admin_key_failure_raises(self):
        with _fake_ssm(mock.Mock(side_effect=RuntimeError('AccessDenied'))), \
                mock.patch.object(U, 'SearchClientSync') as client:
            with self.assertRaises(RuntimeError):   # 예외여야 스트림이 배치를 재시도한다
                U.lambda_handler({'Records': []}, None)
        client.assert_not_called()
        self.assertIsNone(U.algolia_client)


if __name__ == '__main__':
    unittest.main()
