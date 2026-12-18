import { additionalAccess } from "./access-locales.js";
import type { Locale } from "./locales";

const accessCopy = {
  en: {
    signUp: "Sign up",
    logIn: "Log in",
    online: "Use Taskilo online",
    downloads: "Download apps",
    playbooks: "Playbooks",
    loginHint: "Already have an account?",
    heading: "Choose where to use Taskilo",
    intro:
      "Start online, or choose an app for your device. These are separate ways to get started.",
    webLabel: "In your browser",
    webTitle: "Taskilo online",
    webBody: "Create an account or log in to use Taskilo’s server. Nothing to install or set up.",
    webStatus: "Available now",
    desktopLabel: "On your computer",
    desktopTitle: "Taskilo Desktop",
    desktopBody:
      "macOS (Apple silicon + Intel), Windows, and Linux. The setup screen appears inside the installed app—not on this website.",
    desktopLink: "Desktop downloads",
    desktopStatus: "Release in preparation",
    desktopReady: "View available releases",
    mobileLabel: "On your phone or tablet",
    mobileTitle: "Taskilo Mobile",
    mobileBody:
      "iPhone, iPad, and Android. Request beta access, confirm your email, then wait for an approved invitation. Already invited? Open your invitation email on your device.",
    mobileLink: "Request mobile access",
    mobileStatus: "By request or invitation only",
    mobileReady: "Invitation required",
    localNote:
      "Sign in to Taskilo Desktop and open Settings → Computers to let bots use this computer. To run Taskilo locally, choose This computer during setup.",
    preview: "A look inside Taskilo",
    previewHint: "Product preview.",
  },
  de: {
    signUp: "Registrieren",
    logIn: "Anmelden",
    online: "Taskilo online nutzen",
    downloads: "Apps herunterladen",
    playbooks: "Playbooks",
    loginHint: "Schon ein Konto?",
    heading: "So nutzt du Taskilo",
    intro: "Starte online oder wähle eine App für dein Gerät. Das sind getrennte Einstiegswege.",
    webLabel: "Im Browser",
    webTitle: "Taskilo online",
    webBody:
      "Registriere dich oder melde dich an, um Taskilos Server zu nutzen. Keine Installation oder Einrichtung.",
    webStatus: "Jetzt verfügbar",
    desktopLabel: "Auf deinem Computer",
    desktopTitle: "Taskilo Desktop",
    desktopBody:
      "macOS (Apple Silicon + Intel), Windows und Linux. Der Einrichtungsbildschirm erscheint in der installierten App—nicht auf dieser Website.",
    desktopLink: "Desktop-Downloads",
    desktopStatus: "Veröffentlichung in Vorbereitung",
    desktopReady: "Verfügbare Versionen ansehen",
    mobileLabel: "Auf Handy oder Tablet",
    mobileTitle: "Taskilo Mobile",
    mobileBody:
      "iPhone, iPad und Android. Prüfe die TestFlight-Einladung oder den Android-Testlink und melde dich mit deinem Taskilo-Konto an.",
    mobileLink: "Mobilen Zugang anfragen",
    mobileStatus: "Nur auf Anfrage oder Einladung",
    mobileReady: "Einladung erforderlich",
    localNote:
      "Melde dich in Taskilo Desktop an und öffne Einstellungen → Computer, damit Bots diesen Computer nutzen können. Wähle bei der Einrichtung Diesen Computer, um Taskilo lokal auszuführen.",
    preview: "Ein Blick in Taskilo",
    previewHint: "Produktvorschau.",
  },
  ko: {
    signUp: "회원가입",
    logIn: "로그인",
    online: "Taskilo 온라인 사용",
    downloads: "앱 다운로드",
    playbooks: "플레이북",
    loginHint: "이미 계정이 있나요?",
    heading: "Taskilo 사용 방법을 선택하세요",
    intro: "온라인으로 시작하거나 기기에 맞는 앱을 선택하세요. 각각 별도의 시작 방법입니다.",
    webLabel: "브라우저에서",
    webTitle: "Taskilo 온라인",
    webBody:
      "회원가입하거나 로그인하면 Taskilo 서버를 사용할 수 있습니다. 설치나 설정이 필요 없습니다.",
    webStatus: "지금 사용 가능",
    desktopLabel: "컴퓨터에서",
    desktopTitle: "Taskilo 데스크톱",
    desktopBody:
      "macOS(Apple Silicon + Intel), Windows, Linux. 설정 화면은 이 웹사이트가 아닌 설치된 앱 안에 표시됩니다.",
    desktopLink: "데스크톱 다운로드",
    desktopStatus: "출시 준비 중",
    desktopReady: "사용 가능한 버전 보기",
    mobileLabel: "휴대폰 또는 태블릿에서",
    mobileTitle: "Taskilo 모바일",
    mobileBody:
      "iPhone, iPad, Android. TestFlight 초대 또는 Android 테스트 링크를 확인하고 Taskilo 계정으로 로그인하세요.",
    mobileLink: "모바일 이용 신청",
    mobileStatus: "신청 또는 초대 전용",
    mobileReady: "초대 필요",
    localNote:
      "Taskilo 데스크톱에 로그인하고 설정 → 컴퓨터에서 봇이 이 컴퓨터를 사용하도록 허용하세요. Taskilo를 로컬에서 실행하려면 초기 설정에서 이 컴퓨터를 선택하세요.",
    preview: "Taskilo 미리 보기",
    previewHint: "제품 미리 보기.",
  },
  zh: {
    signUp: "注册",
    logIn: "登录",
    online: "在线使用 Taskilo",
    downloads: "下载应用",
    playbooks: "工作流程",
    loginHint: "已有账号？",
    heading: "选择使用 Taskilo 的方式",
    intro: "在线开始，或选择适合设备的应用。这些是不同的使用入口。",
    webLabel: "浏览器",
    webTitle: "Taskilo 网页版",
    webBody: "注册或登录即可使用 Taskilo 的服务器，无需安装或设置。",
    webStatus: "现已可用",
    desktopLabel: "电脑",
    desktopTitle: "Taskilo 桌面版",
    desktopBody:
      "macOS（Apple 芯片 + Intel）、Windows 和 Linux。设置界面位于安装后的应用中，而不是本网站。",
    desktopLink: "桌面版下载",
    desktopStatus: "版本准备中",
    desktopReady: "查看可用版本",
    mobileLabel: "手机或平板",
    mobileTitle: "Taskilo 移动版",
    mobileBody:
      "iPhone、iPad 和 Android。查看 TestFlight 邀请或 Android 测试链接，然后使用 Taskilo 账号登录。",
    mobileLink: "申请移动版访问",
    mobileStatus: "仅限申请或邀请",
    mobileReady: "需要邀请",
    localNote:
      "登录 Taskilo 桌面应用，在设置 → 电脑中允许机器人使用此电脑。如需在本地运行 Taskilo，请在初始设置时选择此电脑。",
    preview: "了解 Taskilo 界面",
    previewHint: "产品预览。",
  },
} satisfies Partial<Record<Locale, Record<string, string>>>;

export function getAccessCopy(locale: Locale) {
  const translation = additionalAccess[locale as keyof typeof additionalAccess]?.copy;
  return translation
    ? { ...accessCopy.en, ...translation }
    : (accessCopy[locale as keyof typeof accessCopy] ?? accessCopy.en);
}

const accessPresentation = {
  en: {
    heading: "Wherever you are",
    web: "Web",
    desktop: "Desktop",
    mobile: "Mobile",
    start: "Get started",
    preview: "Mobile app preview",
    advanced: "Use this computer",
  },
  de: {
    heading: "Wo immer du bist",
    web: "Web",
    desktop: "Desktop",
    mobile: "Mobil",
    start: "Loslegen",
    preview: "Vorschau der mobilen App",
    advanced: "Diesen Computer nutzen",
  },
  ko: {
    heading: "어디에서나 함께",
    web: "웹",
    desktop: "데스크톱",
    mobile: "모바일",
    start: "시작하기",
    preview: "모바일 앱 미리 보기",
    advanced: "이 컴퓨터 사용",
  },
  zh: {
    heading: "随时随地使用",
    web: "网页",
    desktop: "桌面",
    mobile: "移动",
    start: "开始使用",
    preview: "移动应用预览",
    advanced: "使用此电脑",
  },
} satisfies Partial<Record<Locale, Record<string, string>>>;

export const getAccessPresentation = (locale: Locale) =>
  additionalAccess[locale as keyof typeof additionalAccess]?.presentation ??
  accessPresentation[locale as keyof typeof accessPresentation] ??
  accessPresentation.en;
