# 백엔드·프론트 배포 (`docs/backend/Deploy.md`)

> 작성일: 2026-11-19 · 작성자: 진오 · 관련 이슈: #22

## 📌 목적
콘솔에서 클릭으로 만든 설정은 코드에 남지 않는다. 처음 한 번 하는 설정을 다시 할 수 있게, 문제가 생겼을 때 볼 곳을 바로 찾게 적어 둔다. 평소 배포는 `main` 머지 시 자동(CD)으로 할 예정이다 — CD 설정은 7절에 추가한다.

실제 인스턴스 ID·주소는 이 문서에 적지 않는다. GitHub 저장소 변수(Settings → Secrets and variables → Actions → Variables)를 참고한다.

## 🧭 구성

리전: 서울(`ap-northeast-2`). CloudFront와 WAF는 전역 서비스라 리전이 없다.

```
[휴대폰 브라우저]
   │ ① 화면 (HTTPS)        → Netlify: Frontend/out 정적 파일
   │ ② POST /arrange (HTTPS)
   ▼
[CloudFront xxxx.cloudfront.net]  Free 요금제 · WAF 포함 · 캐시 끔 · 응답 대기 60초 · Origin 헤더 전달
   │ ③ HTTP :8000 (보안 그룹: CloudFront 관리형 접두사 목록만 허용)
   ▼
[EC2 t3.small] Docker 컨테이너 gridflow → uvicorn → Backend/main.py → Ai/
```

| 리소스 | 이름 | 비고 |
|---|---|---|
| EC2 인스턴스 | `gridflow-backend` | t3.small, Ubuntu 24.04, gp3 30GB, 탄력적 IP |
| 보안 그룹 | `gridflow-backend-sg` | 인바운드 8000 ← CloudFront 접두사 목록 하나뿐 |
| EC2 역할 | `gridflow-ec2` | SSM 접속 + ECR 읽기 |
| CloudFront 배포 | `gridflow-backend` | 오리진 = EC2 퍼블릭 DNS |
| 도커 컨테이너 | `gridflow` | `--restart unless-stopped` |
| Netlify 프로젝트 | `gridflowapp` | `main` 자동 배포 |
| (CD에서 추가) GitHub용 역할 · ECR | `gridflow-github-deploy` · `gridflow-backend` | 7절 |

## 🔧 처음 한 번 하는 설정

### 1. 계정
- 루트 계정 MFA(인증 앱). 작업용 IAM 사용자는 아직 만들지 않음 — CD는 사용자가 아니라 OIDC 역할로 접근하므로 필수는 아니지만, 콘솔 작업을 루트로 계속하는 건 권장되지 않아 여유 있을 때 만든다
- AWS Budgets: 비용 예산 `gridflow-monthly`, 월 $30 고정. 템플릿(간소화) 방식은 알림이 85%·100%·예측 100%로 고정돼 초반 이상을 늦게 알기 때문에 **사용자 지정(고급)**으로 만들고 알림 임계값을 **절대값** $5 / $20 / $30(실제 비용)으로 넣음. 단위를 `%`로 두면 30달러의 5%가 되니 주의
- 크레딧 없음 — 처음부터 실제 요금이 나간다

### 2. EC2 역할 · 인스턴스 · 탄력적 IP
- 역할 `gridflow-ec2`: 신뢰 대상 EC2, 정책 `AmazonSSMManagedInstanceCore`(Session Manager 접속), `AmazonEC2ContainerRegistryReadOnly`(CD에서 ECR 이미지 받기). IAM은 전역이라 리전과 무관
- 인스턴스: Ubuntu Server 24.04 LTS(x86), t3.small(CLIP을 올리려면 메모리 2GB 필요 — micro는 1GB라 빠듯), **키 페어 없음**, 보안 그룹 새로 만들되 기본 SSH 규칙은 지움, 스토리지 gp3 **30GB**(이미지에 CLIP 가중치가 들어가 기본 8GB로는 부족, 공유 파일 시스템(EFS)은 추가하지 않음), 고급 세부 정보 → IAM 인스턴스 프로파일 `gridflow-ec2`
- 탄력적 IP 할당 → 인스턴스에 **연결**까지 해야 함(할당만 하면 쓰지 않는 주소에 요금만 나감). 껐다 켜도 주소가 고정돼야 CloudFront 오리진(EC2 퍼블릭 DNS)이 안 바뀐다. 연결한 뒤에 퍼블릭 IPv4 DNS를 확인해야 새 주소가 나온다
- 인스턴스는 다른 리전으로 옮길 수 없다. 리전을 잘못 골랐으면 지우고 다시 만든다(탄력적 IP 릴리스 → 인스턴스 종료 → 보안 그룹 삭제 순)

### 3. 서버 준비 (Session Manager)
EC2 → 인스턴스 → 선택 → 연결 → Session Manager. 처음엔 SSM 에이전트가 역할을 인식할 때까지 몇 분 걸릴 수 있다. 접속하면 `/`에서 시작하므로 파일 작업 전에 `cd ~`. 긴 명령을 여러 개 이어 붙여 넣으면 잘리는 경우가 있어 한 줄씩 실행한다.

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
sudo apt-get update
sudo apt-get install -y docker.io git
sudo systemctl enable --now docker
sudo snap install aws-cli --classic
free -h          # Swap 2.0Gi
docker --version
aws --version
```

스왑 2GB는 메모리 2GB에서 도커 빌드·모델 로딩 중 메모리 부족으로 죽는 것을 막기 위함.

### 4. 보안 그룹
`gridflow-backend-sg` 인바운드: 사용자 지정 TCP, 포트 8000, 소스 = 접두사 목록 `com.amazonaws.global.cloudfront.origin-facing`. 다른 규칙 없음(22번도 열지 않음 — Session Manager로 접속). 사람이 탄력적 IP로 직접 들어오는 건 막히고 CloudFront만 통과한다.

### 5. CloudFront

| 설정 | 값 | 이유 |
|---|---|---|
| 요금제 | Free ($0/월) | 개인 프로젝트 트래픽으로 한도에 한참 못 미침. 한도를 넘어도 과금이 아니라 속도 제한 |
| 오리진 유형 | 기타(Other) | 공개 주소가 있는 일반 서버. VPC 오리진은 사설 서브넷 등 설정이 많아 쓰지 않음 |
| 오리진 | EC2 퍼블릭 IPv4 DNS (`http://`, `:8000` 없이) | CloudFront 오리진은 IP가 아니라 도메인 이름을 받음 |
| 오리진 프로토콜 / 포트 | HTTP only / 8000 | 컨테이너가 HTTP만 함. HTTPS로 두면 502. 도메인이 없어 EC2에 인증서를 붙이지 않음 — CloudFront↔EC2 구간은 암호화되지 않지만 로그인·개인정보·저장된 사진이 없어 감수 |
| 응답 시간 초과 | 60초 | 기본 30초면 사진이 많을 때 끊길 수 있음. 60초가 신청 없이 넣을 수 있는 최대값, 프론트 대기(65초)보다 짧게 |
| 뷰어 프로토콜 | Redirect HTTP to HTTPS | |
| 허용 메서드 | GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE | `/arrange`는 POST, CORS 사전 확인은 OPTIONS |
| 캐시 정책 | CachingDisabled | 요청마다 사진이 달라 저장해 둘 응답이 없음 |
| 원본 요청 정책 | AllViewerExceptHostHeader | 브라우저의 `Origin` 헤더·본문을 EC2까지 전달(없으면 CORS 깨짐). `Host`만 빼야 EC2 주소로 요청이 감 |
| WAF | Free 요금제에 포함돼 켜짐, 모니터 모드 끔 | 단 아래 규칙 하나를 바꿔야 사진 업로드가 됨 |

**WAF 규칙 변경(필수):** 기본 규칙 묶음 `AWS-AWSManagedRulesCommonRuleSet` 안의 `SizeRestrictions_BODY`가 요청 본문 8KB 초과를 차단해, 512px 사진 한 장만 넣어도 403 "Request blocked"가 난다. WAF & Shield → 보호 팩(웹 ACL) → 리전 선택을 **Global (CloudFront)**로 바꿔야 목록에 보임 → 배포에 연결된 웹 ACL → 규칙 → `AWS-AWSManagedRulesCommonRuleSet` 편집 → `SizeRestrictions_BODY`만 **Count로 재정의**. 다른 크기 규칙(QUERYSTRING, Cookie_HEADER, URIPATH)과 다른 두 묶음(`AmazonIpReputationList`, `KnownBadInputsRuleSet`)은 그대로 둔다. 업로드 크기는 백엔드가 장수(20장)·용량(장당 5MB)으로 제한한다.

### 6. Netlify
GitHub `jinohpark371/GridFlow` 연결.

| 설정 | 값 |
|---|---|
| Branch to deploy | `main` |
| Base directory | `Frontend` |
| Build command | `npm run build` |
| **Publish directory** | `Frontend/out` |
| 환경 변수 `NEXT_PUBLIC_API_BASE_URL` | CloudFront 주소(`https://xxxx.cloudfront.net`, 끝 `/` 없이) — 빌드 때 화면 코드에 박힘. 안 넣으면 `localhost:8000`으로 요청함 |
| 환경 변수 `NODE_VERSION` | `22` (`Frontend/.nvmrc`도 22라 그걸로도 잡힘) |
| 환경 변수 `NPM_VERSION` | `11.6.2` — lock 파일을 만든 로컬 npm과 맞춤. CI에서 npm 10이 lock 파일을 다르게 읽어 설치가 깨졌던 것과 같은 이유 |

- 사이트 이름은 전 세계에서 하나뿐이어야 함(`gridflow`는 이미 사용 중이라 `gridflowapp`). 이름을 바꾸면 백엔드 `ALLOWED_ORIGINS`도 바꿔야 한다
- **Publish directory를 비워 두면** 기본값인 Base directory(`Frontend`) 전체가 올라가 빌드는 성공해도 모든 주소가 404가 난다(로그: `Custom publish path detected. Proceeding with the specified path: 'Frontend'`). Task 13에서 `netlify.toml`로 고정해 콘솔 값이 바뀌어도 안 틀어지게 할 예정
- PR 미리보기 주소는 CORS 허용 목록에 넣지 않는다 — 미리보기에서는 화면만 확인

### 7. CD용 설정 — Task 13에서 추가

## ⚙️ 수동 배포·확인 명령

CD가 생기기 전, 또는 CD가 고장 났을 때 EC2에서 직접 빌드·실행하는 방법(빌드 10~20분):

```bash
cd ~
git clone https://github.com/jinohpark371/GridFlow.git   # 이미 있으면 cd GridFlow && git pull
cd GridFlow
sudo docker build -t gridflow-backend:manual .
sudo docker rm -f gridflow
sudo docker run -d --name gridflow --restart unless-stopped -p 8000:8000 -e ALLOWED_ORIGINS=https://<Netlify 주소>,http://localhost:3000 gridflow-backend:manual
sleep 90
curl -s localhost:8000/health    # {"status":"ok"}
```

빌드 중 `Running pip as the 'root' user`, `A new release of pip`, `unauthenticated requests to the HF Hub` 경고는 무시해도 된다.

허용 주소만 바꿀 때는 이미지를 다시 빌드하지 않고 `docker rm -f` → `docker run`만 다시 한다.

바깥에서 확인(로컬 PC):

```bash
curl -s https://<CloudFront 주소>/health                                  # {"status":"ok"}
curl -s -m 5 http://<탄력적 IP>:8000/health; echo "exit=$?"              # exit=28 (직접 접속 막힘)
curl -s -o /dev/null -D - -X OPTIONS https://<CloudFront 주소>/arrange \
  -H "Origin: https://<Netlify 주소>" -H "Access-Control-Request-Method: POST" | grep -i access-control-allow-origin
```

실측 스크립트(512px로 줄인 `samples/` 사진으로 8장·20장):

```bash
.venv/Scripts/python.exe -c "
import io, sys, time, httpx
from pathlib import Path
from PIL import Image
url = sys.argv[1] + '/arrange'
paths = sorted(Path('samples').glob('*.JPG'))
def small(p):
    img = Image.open(p).convert('RGB'); img.thumbnail((512, 512))
    buf = io.BytesIO(); img.save(buf, 'JPEG', quality=85); return buf.getvalue()
blobs = [small(p) for p in paths]
for n in [8, 20]:
    files = [('photos', (f'{i}.jpg', blobs[i % len(blobs)], 'image/jpeg')) for i in range(n)]
    t = time.perf_counter()
    r = httpx.post(url, data={'theme': 'warm golden hour sunset photography', 'group_ids': ['0'] * n}, files=files, timeout=120)
    print(n, '장:', r.status_code, f'{time.perf_counter() - t:.1f}s')
" https://<CloudFront 주소>
```

## ⚠️ 문제 해결
- **사진을 넣은 요청만 403 "Request blocked"(CloudFront가 보낸 HTML)**: WAF `SizeRestrictions_BODY`가 Count로 바뀌었는지(5절). 사진 없는 작은 POST는 백엔드가 400 "photos가 비어있음"으로 답하는지로 구분 가능
- **브라우저 콘솔에 CORS 에러 / 사전 확인이 400**: ① `sudo docker inspect gridflow`의 `ALLOWED_ORIGINS`에 Netlify 주소가 정확히(끝 `/` 없이) 있는지 ② CloudFront 원본 요청 정책이 `AllViewerExceptHostHeader`인지 ③ 허용 메서드에 OPTIONS가 있는지
- **Netlify 사이트가 전부 404 "Page not found"**: Publish directory가 `Frontend/out`인지(6절). 배포 로그의 `Custom publish path` 줄 확인
- **CloudFront 502**: 오리진 프로토콜이 HTTP only·포트 8000인지. **504**: 컨테이너가 떠 있는지(`sudo docker ps`, `sudo docker logs --tail 100 gridflow`), 막 띄웠으면 모델 로딩 1~2분 대기, 보안 그룹 8000 소스 확인
- **Session Manager 연결 버튼이 안 됨**: 인스턴스 역할에 `AmazonSSMManagedInstanceCore`가 붙었는지, 붙인 뒤 몇 분 대기
- **`git clone`이 Permission denied**: Session Manager는 `/`에서 시작함 — `cd ~` 후 다시
- **`mkswap: Nowhere to set up swap`**: 붙여 넣은 명령이 잘린 것. 한 줄씩 다시
- **메모리 부족(컨테이너가 계속 재시작)**: `free -h`로 스왑 확인, `sudo docker stats --no-stream gridflow`

## 📊 실측 기록 (2026-11-19)

로컬 PC → CloudFront → EC2, 512px로 줄인 `samples/` 사진, 테마 골든아워

| 요청 | 결과 | 시간 |
|---|---|---|
| 1장 (컨테이너를 새로 띄운 뒤 첫 요청) | 200 | 6.0초 |
| 8장 | 200 | 2.8초 |
| 20장 (최대) | 200 | 6.2초 |
| `/health` | 200 | 0.6초 |

- 20장도 CloudFront 제한(60초)에 한참 여유 — `MAX_PHOTOS`·인스턴스를 바꿀 필요 없음
- 컨테이너 메모리(대기 중): 318MiB / 1.86GiB(17%). 분석 직후 최대 메모리는 아직 재지 않음
- 실제 사이트(Netlify)에서 테마를 바꿔 가며 분석해 정상 동작 확인
- 예상 월 비용(서울, 상시 운영): EC2 t3.small 약 $19 + gp3 30GB 약 $3 + 공인 IPv4 약 $3.6 + 기타 $1 안팎 = 약 $26. CloudFront는 Free 요금제
