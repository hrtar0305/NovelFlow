variable "name" {
  type = string
}

# zip 함수: build.py 가 만든 {zip, hash}. 이미지 함수는 대신 image_uri + image_command.
variable "package" {
  type = object({
    zip  = string
    hash = string
  })
  default = null
}

variable "image_uri" {
  type    = string
  default = null

  # 둘 다 없거나 둘 다 있으면 plan 에서 바로 멈춘다(없으면 split(null) 같은 알아보기 힘든 오류가 났다).
  validation {
    condition     = (var.package == null) != (var.image_uri == null)
    error_message = "package(zip) 와 image_uri(이미지) 중 정확히 하나만 주세요."
  }
}

variable "image_command" {
  type    = list(string)
  default = null
}

variable "handler" {
  type    = string
  default = null
}

variable "runtime" {
  type    = string
  default = "python3.13"
}

# build.py 의 pip 플랫폼과 맞아야 해서 기본값을 두지 않는다.
variable "architecture" {
  type = string
}

variable "timeout" {
  type = number
}

variable "memory_size" {
  type = number
}

variable "environment" {
  type    = map(string)
  default = {}
}

# 로그 그룹 쓰기 외에 이 함수가 쓰는 권한 (인라인 정책 하나)
variable "policy_json" {
  type = string
}

# Global Constraints: 수집 · 적재 · 알림 쪽 365, 웹 API · 워머 30
variable "log_retention_days" {
  type = number
}
