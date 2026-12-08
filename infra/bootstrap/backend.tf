# 처음 한 번만: 상태 버킷이 아직 없으므로
#   1) 이 파일을 옆으로 옮긴다
#   2) terraform init && terraform apply  (로컬 상태)
#   3) 이 파일을 되돌린다
#   4) make init STACK=bootstrap 를 -migrate-state 와 함께 실행 (make -C infra init STACK=bootstrap INIT_ARGS=-migrate-state)
#   5) 로컬 terraform.tfstate* 를 지운다
terraform {
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    region       = "ap-northeast-2"
    use_lockfile = true
    encrypt      = true
  }
}
