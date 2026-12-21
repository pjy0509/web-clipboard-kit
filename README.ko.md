![npm](https://img.shields.io/npm/v/web-clipboard-kit)
![bundle size](https://img.shields.io/bundlephobia/minzip/web-clipboard-kit)
![types](https://img.shields.io/npm/types/web-clipboard-kit)

*[English](./README.md) · 한국어*

# web-clipboard-kit

IE 9 이상의 모든 브라우저에서 동작하는 TypeScript 클립보드 라이브러리입니다.

- 텍스트, HTML, 이미지를 클립보드에 쓰고 읽습니다.
- 복사·잘라내기·붙여넣기 이벤트를 모든 엔진에서 같은 형식으로 처리합니다.
- 브라우저에서 사용할 수 있는 방법을 순서대로 시도합니다.
- 브라우저 자체 방법이 없으면 Flash, Silverlight, 서명된 Java 애플릿을 사용합니다.

```bash
npm install web-clipboard-kit
```

## API 한눈에 보기

| 멤버 | 타입 | 설명 |
| --- | --- | --- |
| `ClipboardKit.version` | `string` | 설치된 패키지 버전 |
| `ClipboardKit.supported` | `ClipboardSupport` | `{write, read}`: 현재 브라우저에서 사용할 수 있는 쓰기·읽기 방법(시도 순서) |
| `ClipboardKit.config` | `ClipboardConfig` | 플러그인 설정 |
| `ClipboardKit.write(data)` | `Promise<WriteResult>` | 텍스트, HTML, 이미지 쓰기(각 항목 선택, 문자열은 텍스트) |
| `ClipboardKit.read()` | `Promise<ReadResult>` | 텍스트, HTML, 이미지 읽기 |
| `ClipboardKit.readText()` | `Promise<string>` | 텍스트만 읽기(텍스트 읽기 권한만 요청) |
| `ClipboardKit.bind(target, options?)` | `ReleaseBinding` | 클릭 시 복사 또는 붙여넣기할 요소 지정 |
| `ClipboardKit.subscribe(type, callback, options?)` | `() => void` | `copy`, `cut`, `paste` 이벤트 구독 |
| `ClipboardKit.configure(options)` | `ClipboardConfig` | Java 사용 여부, 허용 도메인, 대기 시간, 프롬프트 폴백 지정 |
| `ClipboardKit.prepare()` | `Promise<('flash' \| 'silverlight' \| 'java')[]>` | 필요한 플러그인 미리 불러오기 |
| `ClipboardKit.select(target)` | `string` | 요소 내용 선택 후 선택한 텍스트 반환(iOS 입력란 포함) |

`write()`는 `{method, formats}`, `read()`는 `{method, formats, text, html, image}`로 이행됩니다. 결과에는
성공한 방법(`method`)과 쓰거나 읽은 형식(`formats`: `"text"`, `"html"`, `"image"`)이 포함됩니다.

실패하면 `ClipboardError`로 거부됩니다. `ClipboardError`는 다음 필드가 있는 `Error`입니다.

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `code` | `"no-data" \| "unsupported" \| "not-allowed" \| "failed"` | 실패 원인 |
| `attempted` | `ClipboardAttempt[]` | 시도한 방법별 `{method, error}`(시도 순서) |

| `code` | 의미 |
| --- | --- |
| `no-data` | 쓸 데이터 없음 |
| `unsupported` | 사용할 수 있는 방법 없음 |
| `not-allowed` | 시도한 모든 방법이 거부됨(사용자 제스처 없음, 권한 거부) |
| `failed` | 기타 실패 |

---

## 사용법

```js
// ESM
import ClipboardKit from 'web-clipboard-kit'

// CommonJS
const { default: ClipboardKit } = require('web-clipboard-kit')
```

```html
<!-- UMD -->
<script src="https://unpkg.com/web-clipboard-kit/dist/clipboard-kit.umd.min.js"></script>
<script>
    document.getElementById('copy').onclick = function () {
        window.ClipboardKit.default.write('Hello').then(function (result) {
            console.log('copied by', result.method)
        })
    }
</script>
```

```ts
// TypeScript
import ClipboardKit, {type ClipboardError, type WriteResult} from 'web-clipboard-kit'

button.addEventListener('click', async () => {
  try {
    const result: WriteResult = await ClipboardKit.write({text: 'Hello', html: '<b>Hello</b>'})
  } catch (error) {
    console.log((error as ClipboardError).code)
  }
})
```

## 쓰기

`write()`는 사용자의 클릭이나 키 입력 핸들러 안에서 호출합니다. 플러그인과 앱 셸을 제외한 모든 방법에는
사용자 제스처가 필요합니다.

아래 순서로 시도하고, 처음 성공한 방법을 결과로 반환합니다.

| # | `method` | 사용 조건 | 쓰기 형식 |
| --- | --- | --- | --- |
| 1 | `native` | Capacitor, Cordova(`cordova-clipboard`), Electron, NW.js | Capacitor: 텍스트 또는 이미지 · Cordova: 텍스트 · Electron, NW.js: 텍스트, HTML, 이미지 |
| 2 | `async` | `navigator.clipboard`(Chrome 66, Firefox 63, Safari 13.1, iOS 13.4) | 텍스트 · `ClipboardItem` 지원 시 HTML, 이미지(Chrome 76, Firefox 127, Safari 13.1) |
| 3 | `legacy` | IE의 `window.clipboardData`(텍스트만 쓸 때) | 텍스트 |
| 4 | `exec` | `document.execCommand('copy')`(Chrome 42, Firefox 41, Safari 10, iOS 10, Opera 29, 삼성 인터넷 4, IE 9, Edge 12) | 텍스트, HTML |
| 5 | `legacy` | IE에서 `exec`로 HTML 쓰기 실패 시 | 텍스트 |
| 6 | `xpcom` | `signed.applets.codebase_principal_support`를 켠 Firefox 17 미만 | 텍스트, HTML |
| 7 | `async` | `ClipboardItem` 미지원 브라우저에서 복사 명령 실패 시 `navigator.clipboard.writeText` | 텍스트 |
| 8 | `flash` | `prepare()`로 무비를 불러온 Flash Player 9(이후 버전은 무비를 직접 클릭할 때만 사용) | 텍스트 |
| 9 | `java` | `config.java`를 켠 경우 서명된 애플릿 | 텍스트와 HTML, 또는 이미지 |
| 10 | `prompt` | `config.prompt`를 켠 경우 `window.prompt`로 텍스트 표시 | 텍스트(사용자가 직접 복사) |

- HTML만 지정하면 `innerText`와 같은 규칙으로 텍스트를 생성합니다. 블록은 줄바꿈, 문단은 빈 줄, 표의 칸은
  탭으로 구분합니다.
- 이미지는 PNG로 변환해 씁니다.
- 복사 명령에 사용하는 HTML은 스크립트가 실행되지 않는 별도 문서에서 파싱합니다. 스크립트, 이벤트 핸들러,
  프레임, `javascript:` 주소는 제거합니다.
- 복사 후 선택 영역과 포커스를 복원합니다. 라이브러리의 복사는 페이지의 `copy` 리스너에 전달되지 않습니다.

## 읽기

`read()`는 아래 순서로 시도합니다. 읽기에는 사용자 제스처나 사용자 허용이 필요합니다.

| # | `method` | 사용 조건 |
| --- | --- | --- |
| 1 | `native` | Capacitor, Cordova, Electron, NW.js |
| 2 | `async` | `navigator.clipboard.read()`(Chrome 76, Firefox 127, Safari 13.1), 실패 시 `readText()` |
| 3 | `exec` | 확장 프로그램 페이지의 붙여넣기 명령 |
| 4 | `legacy` | IE의 텍스트(허용 확인 창 표시) |
| 5 | `xpcom` | `signed.applets.codebase_principal_support`를 켠 Firefox 17 미만 |
| 6 | `java` | `config.java`를 켠 경우 서명된 애플릿 |

Flash는 읽기를 지원하지 않습니다. Silverlight로 읽으려면 `bind()`에 `action: 'paste'`를 지정합니다.

## 요소에 연결하기

```js
const release = ClipboardKit.bind(document.getElementById('copy'), {
  data: (target) => target.getAttribute('data-copy'),   // 함수 또는 고정 값
  onCopy: (result) => console.log('copied by', result.method),
  onError: (error) => console.log(error.code),
})
```

브라우저 자체 방법이 있으면 요소를 클릭할 때 `write()` 또는 `read()`를 실행합니다.

브라우저 자체 방법이 없으면(Safari 10 미만, Firefox 41 미만, Chrome 42 미만, Opera 29 미만) 포인터가 요소 위에
있는 동안 투명한 플러그인을 요소 위에 배치합니다.

- 복사: Flash, Flash가 없으면 Silverlight
- 붙여넣기: Silverlight
- 플러그인이 요소를 덮는 동안 요소에 `clipboard-kit-hover`, `clipboard-kit-active` 클래스가 추가됩니다.
- 플러그인은 `bind()`를 호출할 때 불러옵니다. 불러오기 전에는 요소의 클릭으로 처리합니다.
- `data` 함수는 값을 동기적으로 반환해야 합니다.
- 플러그인은 텍스트와 HTML만 쓸 수 있습니다.

## 이벤트

```js
ClipboardKit.subscribe('copy', (info) => {
  info.setData({text: info.selectedText() + '\n— example.com에서 복사', html: '…'})
})

ClipboardKit.subscribe('paste', (info) => {
  console.log(info.formats, info.getText(), info.getHtml(), info.getImage())
}, {target: editor})
```

| `info` 멤버 | 설명 |
| --- | --- |
| `type` | `copy`, `cut`, `paste` |
| `event` | 엔진의 원본 이벤트 |
| `target` | 이벤트가 발생한 요소 |
| `formats` | 붙여넣은 데이터의 형식 |
| `getText()`, `getHtml()`, `getImage()` | 붙여넣은 텍스트, HTML, 이미지 |
| `setData(data)` | 복사·잘라내기할 데이터 지정(IE는 텍스트만) |
| `selectedText()` | 복사·잘라내기 시 선택한 텍스트 |
| `preventDefault()` | 엔진의 기본 복사·잘라내기·붙여넣기 취소 |

Firefox 22 미만과 Presto 기반 Opera의 붙여넣기 이벤트에는 데이터가 없습니다. 해당 브라우저에서는
`catchPaste: true`를 지정합니다.

- 대상에서 누른 붙여넣기 단축키의 내용을 숨겨진 편집 요소에서 읽어 콜백에 전달합니다.
- 콜백에서 `preventDefault()`를 호출하지 않으면 원래 위치에 붙여넣습니다.

## 설정

```js
ClipboardKit.configure({
  java: true,                                 // Java 사용 여부(기본값 false)
  domains: ['www.example.com'],               // Flash 무비를 호출할 수 있는 페이지 도메인
  timeout: 10000,                             // 플러그인 불러오기 대기 시간(ms)
  prompt: 'Ctrl+C로 복사한 뒤 Enter를 눌러 주세요', // 마지막 폴백의 안내 문구(기본값 false)
})
```

`domains`는 Flash Player 9에서 다른 도메인의 무비로 바로 쓸 때(`write()`의 `flash` 단계)만 필요합니다.
페이지의 도메인을 지정합니다.

### 플러그인 위치

| 불러온 방식 | 플러그인 위치 |
| --- | --- |
| 내 서버의 UMD 또는 압축 빌드를 `<script>`로 불러옴 | 라이브러리 스크립트와 같은 폴더(`dist/`) |
| 앱에 번들한 모듈(webpack, Vite 등으로 `import`) | npm에 배포된 같은 버전 · Flash, Silverlight: `https://cdn.jsdelivr.net/npm/web-clipboard-kit@<버전>/dist/` · Java: `https://unpkg.com/web-clipboard-kit@<버전>/dist/` |
| jsDelivr 또는 unpkg의 `<script>`(버전 지정 여부 무관) | 번들한 모듈과 같음 |

플러그인을 직접 호스팅하려면 플러그인과 같은 폴더의 UMD 빌드를 `<script>`로 불러옵니다.

## 플러그인

| 플러그인 | 지원 버전 | 기능 |
| --- | --- | --- |
| Flash(`clipboard-kit.swf`) | Flash Player 9 이상 | 클릭 시 텍스트 쓰기(Flash Player 10 이상은 HTML 포함) · 읽기 미지원 |
| Silverlight(`clipboard-kit.xap`) | Silverlight 4 이상 | 클릭 시 텍스트 쓰기·읽기 · 첫 사용 시 허용 확인 창 표시 |
| Java(`clipboard-kit.jar`) | Java 5 이상 | 텍스트, HTML, 이미지 쓰기·읽기 · 자체 서명 애플릿 |

Java 7u51부터는 예외 사이트 목록에 없는 사이트의 자체 서명 애플릿을 차단합니다. Java는 `config.java`를
켜기 전에는 사용하지 않습니다.

## 참고

- `Promise`가 없는 엔진(IE 9–11)에서는 `then`, `catch`, `finally`가 있는 폴백 객체를 반환합니다.
- `ClipboardKit`은 동결된 객체입니다. 멤버에 값을 할당해도 바뀌지 않습니다.

## 브라우저 지원

| 브라우저 | 텍스트 | HTML | 이미지 |
| --- | --- | --- | --- |
| Chrome 76+, Edge 79+, Safari 13.1+, Firefox 127+ | `async` | `async` | `async` |
| Firefox 63–126 | `async` | `exec` | — |
| Chrome 42–75, Firefox 41–62, Safari 10–13, Edge 12–18, Opera 29+ | `exec` | `exec` | — |
| IE 9–11 | `legacy`(허용 확인) | `exec`(허용 확인) | — |
| 더 오래된 Chrome, Safari, Firefox, Opera | `bind()`의 Flash 또는 Silverlight, Java, 프롬프트 | `bind()`의 Flash 10 이상, Java | Java |

| 플러그인 | 실행 가능한 브라우저 |
| --- | --- |
| Flash | IE, 2021년 이전의 다른 브라우저(Chrome·Edge 88, Firefox 85, Safari 14에서 제거) |
| Silverlight | IE, NPAPI 지원 브라우저(Firefox 52 미만, Chrome 42 미만) |
| Java | IE, Firefox 52 미만 |

버전은 MDN browser-compat-data 기준입니다.
