# 처음 한 번만: 상태 버킷이 아직 없으므로
#   1) 이 파일을 옆으로 옮긴다
#   2) terraform init && terraform apply  (로컬 상태)
#   3) 이 파일을 되돌린다
#   4) make init STACK=bootstrap 를 -migrate-state 와 함께 실행 (make 인자가 없으면 terraform -chdir=infra/bootstrap init -migrate-state -backend-config=bucket=<버킷> 로 직접)
#   5) 로컬 terraform.tfstate* 를 지운다
terraform {
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    region       = "ap-northeast-2"
    use_lockfile = true
    encrypt      = true
  }
}
