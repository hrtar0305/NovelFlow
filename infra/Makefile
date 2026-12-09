# 사용: make -C infra <타깃> STACK=<data|app|bootstrap>
TF ?= terraform
ACCOUNT = $(shell aws sts get-caller-identity --query Account --output text)
VARFILE = $(if $(filter app,$(STACK)),-var-file=../build/packages.tfvars.json)

.PHONY: init plan apply ci-plan hashes zips images web

init:
	@$(TF) -chdir=$(STACK) init -backend-config=bucket=readerboard-tfstate-$(ACCOUNT) $(INIT_ARGS)

# app 은 입력 해시를 먼저 다시 만든다(apply 가 zips 에 기대는 것과 같다)
plan ci-plan: $(if $(filter app,$(STACK)),hashes)

plan:
	$(TF) -chdir=$(STACK) plan $(VARFILE)

# app 은 zip 만 먼저 만든다. 이미지는 make images 로 따로(ECR 이 생기는 3단계부터).
apply: $(if $(filter app,$(STACK)),zips)
	$(TF) -chdir=$(STACK) apply $(VARFILE)

# CI 는 이 타깃만 부른다 (plan 과 인자가 갈라지지 않게)
ci-plan:
	$(TF) -chdir=$(STACK) plan $(VARFILE) -lock=false -input=false -no-color -out=tfplan

hashes zips images:
	python3 scripts/build.py $@

web:
	TF=$(TF) scripts/deploy_web.sh
