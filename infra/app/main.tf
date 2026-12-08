terraform {
  required_version = "1.17.3"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # 버킷 이름은 -backend-config 로 넘긴다 (make init).
  backend "s3" {
    key          = "app/terraform.tfstate"
    region       = "ap-northeast-2"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = "ap-northeast-2"

  default_tags {
    tags = {
      Project   = "Readerboard"
      ManagedBy = "terraform"
    }
  }
}

# make 가 만드는 infra/build/packages.tfvars.json 의 키 (build.py 가 씀)
variable "packages" {
  type    = any
  default = {}
}

variable "images" {
  type    = any
  default = {}
}
