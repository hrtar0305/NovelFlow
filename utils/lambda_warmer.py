import functools
import json
import os
import urllib3

API_ENDPOINT = os.environ.get('API_ENDPOINT')
API_KEY_PARAM = os.environ.get('API_KEY_PARAM')

http = urllib3.PoolManager()

@functools.cache
def api_key():
    """SSM SecureString 에서 API 키를 컨테이너당 한 번만 읽는다(값은 로그에 남기지 않는다)."""
    import boto3
    return boto3.client('ssm').get_parameter(Name=API_KEY_PARAM, WithDecryption=True)['Parameter']['Value']


def lambda_handler(event, context):
    """
    Lambda warmer for preventing cold start.
    """
    if not API_ENDPOINT:
        print("Error: API_ENDPOINT environment variable is not set.")
        return {"statusCode": 200, "body": json.dumps("Warmer finished. Configuration error noted in logs.")}

    try:
        headers = {'x-api-key': api_key()}
    except Exception as e:   # 워머는 실패해도 호출을 실패시키지 않는다(키 없이 핑하면 403 이라 보내지 않음)
        print(f"Error: could not read API key from SSM parameter {API_KEY_PARAM!r}: {type(e).__name__}")
        return {"statusCode": 200, "body": json.dumps("Warmer finished. API key error noted in logs.")}

    try:
        resp = http.request('GET', API_ENDPOINT, headers=headers)
        print(f"Warmer ping sent to {API_ENDPOINT}. Status: {resp.status}")

        if resp.status == 403:
            print("Received 403 Forbidden. Check if the API Key is correct and associated with a usage plan for this stage.")

        return {"statusCode": 200, "body": json.dumps(f"Warmer finished. Ping status: {resp.status}")}
    except Exception as e:
        print(f"Warmer ping failed with exception: {e}")
        return {"statusCode": 200, "body": json.dumps(f"Warmer finished. Ping failed with exception: {str(e)}")}