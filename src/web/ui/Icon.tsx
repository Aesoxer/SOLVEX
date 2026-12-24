/**
 * Icons. The set is Phosphor (react-icons/pi): monoline with rounded ends, the closest open set to SF Symbols.
 * Like SF Symbols, most icons come in three weights: regular, bold (small arrows and signs) and fill (the selected state).
 * Call sites stay simple: a `strokeWidth` of 2 or more asks for the bold weight, `fill` for the filled one.
 */
import type { IconType } from 'react-icons';
import {
  PiArrowClockwise, PiArrowCounterClockwise, PiArrowLeft, PiArrowRight, PiArrowSquareOut, PiArrowUp, PiArrowUpBold, PiArrowsClockwise, PiAtom, PiBank, PiBell, PiBellFill, PiBookBookmark, PiBookOpen, PiBooks, PiBooksFill,
  PiBone, PiBrain, PiCamera, PiCameraFill, PiCaretDownBold, PiCaretLeftBold, PiCaretRightBold, PiCheck, PiCheckBold, PiCheckCircle, PiCheckCircleFill, PiClock, PiClockCounterClockwise, PiClockCounterClockwiseFill,
  PiCopy, PiCpu, PiCube, PiDatabase, PiDeviceMobile, PiDna, PiDotsThree, PiDotsThreeBold, PiDownloadSimple, PiExport, PiEye, PiEyeSlash, PiFileText, PiFlask, PiFunction, PiGameController, PiGearSix, PiGearSixFill, PiGlobe,
  PiGraduationCap, PiStop, PiStopFill, PiHash, PiHeart, PiHeartFill, PiHeartbeat, PiHouse, PiHouseFill, PiImage, PiInfo, PiKey, PiLaptop, PiLightning, PiLock, PiMagnifyingGlass, PiMagnifyingGlassBold, PiMapTrifold, PiMinus, PiPalette, PiPause, PiPencilSimple, PiPlay, PiPlus,
  PiPlusBold, PiQuestion, PiRuler, PiShield, PiSigma, PiSignOut, PiSlidersHorizontal, PiSparkle, PiSparkleFill, PiSquaresFour, PiStack, PiStar, PiStarFill, PiTable, PiTarget, PiTextT, PiTranslate, PiTrash, PiTriangle,
  PiUploadSimple, PiUser, PiUserFill, PiUsers, PiWarning, PiWarningCircle, PiWifiSlash, PiX, PiXBold,
} from 'react-icons/pi';

interface Def {
  /** regular weight */
  r: IconType;
  /** filled (selected / on) */
  f?: IconType;
  /** bold (a stroke width of 2 and more) */
  b?: IconType;
}

const ICONS: Record<string, Def> = {
  home: { r: PiHouse, f: PiHouseFill },
  catalog: { r: PiBooks, f: PiBooksFill },
  scan: { r: PiCamera, f: PiCameraFill },
  history: { r: PiClockCounterClockwise, f: PiClockCounterClockwiseFill },
  settings: { r: PiGearSix, f: PiGearSixFill },
  plus: { r: PiPlus, b: PiPlusBold },
  'arrow-up': { r: PiArrowUp, b: PiArrowUpBold },
  'arrow-right': { r: PiArrowRight },
  'arrow-left': { r: PiArrowLeft },
  // the small signs of the interface are always a little bolder, like in iOS
  back: { r: PiCaretLeftBold },
  chevron: { r: PiCaretRightBold },
  down: { r: PiCaretDownBold },
  search: { r: PiMagnifyingGlass, b: PiMagnifyingGlassBold },
  star: { r: PiStar, f: PiStarFill },
  close: { r: PiX, b: PiXBold },
  check: { r: PiCheck, b: PiCheckBold },
  copy: { r: PiCopy },
  trash: { r: PiTrash },
  sliders: { r: PiSlidersHorizontal },
  hash: { r: PiHash },
  type: { r: PiTextT },
  image: { r: PiImage },
  camera: { r: PiCamera, f: PiCameraFill },
  user: { r: PiUser, f: PiUserFill },
  logout: { r: PiSignOut },
  shield: { r: PiShield },
  database: { r: PiDatabase },
  palette: { r: PiPalette },
  layout: { r: PiSquaresFour },
  brain: { r: PiBrain },
  cap: { r: PiGraduationCap },
  bell: { r: PiBell, f: PiBellFill },
  layers: { r: PiStack },
  flask: { r: PiFlask },
  sigma: { r: PiSigma },
  function: { r: PiFunction },
  triangle: { r: PiTriangle },
  pen: { r: PiPencilSimple },
  book: { r: PiBookOpen },
  bookmark: { r: PiBookBookmark },
  languages: { r: PiTranslate },
  landmark: { r: PiBank },
  users: { r: PiUsers },
  globe: { r: PiGlobe },
  dna: { r: PiDna },
  atom: { r: PiAtom },
  cpu: { r: PiCpu },
  external: { r: PiArrowSquareOut },
  info: { r: PiInfo },
  alert: { r: PiWarning },
  'alert-circle': { r: PiWarningCircle },
  eye: { r: PiEye },
  'eye-off': { r: PiEyeSlash },
  reset: { r: PiArrowCounterClockwise },
  download: { r: PiDownloadSimple },
  upload: { r: PiUploadSimple },
  refresh: { r: PiArrowsClockwise },
  sparkles: { r: PiSparkle, f: PiSparkleFill },
  ok: { r: PiCheckCircle, f: PiCheckCircleFill },
  share: { r: PiExport },
  more: { r: PiDotsThree, b: PiDotsThreeBold },
  minus: { r: PiMinus },
  'wifi-off': { r: PiWifiSlash },
  phone: { r: PiDeviceMobile },
  laptop: { r: PiLaptop },
  clock: { r: PiClock },
  target: { r: PiTarget },
  key: { r: PiKey },
  lock: { r: PiLock },
  file: { r: PiFileText },
  help: { r: PiQuestion },
  heart: { r: PiHeart, f: PiHeartFill },
  zap: { r: PiLightning },
  game: { r: PiGameController },
  cube: { r: PiCube },
  pulse: { r: PiHeartbeat },
  ruler: { r: PiRuler },
  bone: { r: PiBone },
  map: { r: PiMapTrifold },
  table: { r: PiTable },
  play: { r: PiPlay },
  pause: { r: PiPause },
  stop: { r: PiStop, f: PiStopFill },
  'rotate-cw': { r: PiArrowClockwise },
};

export function Icon({ name, size = 20, strokeWidth = 1.8, fill, className }: { name: string; size?: number; strokeWidth?: number; fill?: string | boolean; className?: string }) {
  const d = ICONS[name] ?? (ICONS.help as Def);
  const C = fill ? (d.f ?? d.r) : strokeWidth >= 2 ? (d.b ?? d.r) : d.r;
  return <C size={size} aria-hidden="true" focusable="false" {...(className ? { className } : {})} />;
}
