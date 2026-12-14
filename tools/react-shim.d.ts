/**
 * Minimal stand-in for @types/react, @types/react-dom: ONLY for type-checking in the offline sandbox where these packages
 * cannot be installed (tsconfig.sandbox.json). With `npm install` the real types are used (tsconfig.json) and this file is ignored.
 * JSX attributes are not checked by it; component props and all non-JSX code are.
 */
declare module 'react' {
  export type ReactNode = any;
  export type ReactElement = any;
  export type Key = string | number;
  export type CSSProperties = Record<string, string | number | undefined>;
  export type ComponentType<P = {}> = (props: P) => ReactNode;
  export type FC<P = {}> = (props: P) => ReactNode;
  /** A subset of the DOM attributes. No index signature on purpose: `Omit<...>` in the components would erase the handler types. */
  export interface BaseAttrs<T> {
    key?: Key; ref?: any; children?: ReactNode; className?: string; id?: string; style?: CSSProperties; title?: string; hidden?: boolean; tabIndex?: number; role?: string; lang?: string;
    onClick?: (e: MouseEvent<T>) => void; onChange?: (e: ChangeEvent<T>) => void; onInput?: (e: FormEvent<T>) => void; onSubmit?: (e: FormEvent<T>) => void;
    onKeyDown?: (e: KeyboardEvent<T>) => void; onKeyUp?: (e: KeyboardEvent<T>) => void; onFocus?: (e: SyntheticEvent<T>) => void; onBlur?: (e: SyntheticEvent<T>) => void;
    onPointerDown?: (e: PointerEvent<T>) => void; onPointerMove?: (e: PointerEvent<T>) => void; onPointerUp?: (e: PointerEvent<T>) => void; onPointerCancel?: (e: PointerEvent<T>) => void;
    disabled?: boolean; name?: string; value?: string | number | readonly string[]; defaultValue?: string | number; placeholder?: string; type?: string; form?: string;
    maxLength?: number; minLength?: number; min?: number | string; max?: number | string; step?: number | string; rows?: number; cols?: number; pattern?: string;
    autoComplete?: string; autoCorrect?: string; autoCapitalize?: string; spellCheck?: boolean; inputMode?: string; enterKeyHint?: string; autoFocus?: boolean;
    required?: boolean; readOnly?: boolean; checked?: boolean; accept?: string; capture?: string | boolean; multiple?: boolean; htmlFor?: string;
    href?: string; target?: string; rel?: string; download?: any; draggable?: boolean;
    strokeWidth?: number | string; fill?: string; stroke?: string; color?: string; width?: number | string; height?: number | string; viewBox?: string; focusable?: string | boolean;
  }
  export type ButtonHTMLAttributes<T> = BaseAttrs<T>;
  export type InputHTMLAttributes<T> = BaseAttrs<T>;
  export type TextareaHTMLAttributes<T> = BaseAttrs<T>;
  export type AnchorHTMLAttributes<T> = BaseAttrs<T>;
  export type SVGAttributes<T> = BaseAttrs<T>;
  export interface SyntheticEvent<T = Element> { currentTarget: T; target: EventTarget; defaultPrevented: boolean; preventDefault(): void; stopPropagation(): void }
  export interface MouseEvent<T = Element> extends SyntheticEvent<T> { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; clientX: number; clientY: number }
  export interface PointerEvent<T = Element> extends MouseEvent<T> { pointerId: number }
  export interface KeyboardEvent<T = Element> extends SyntheticEvent<T> { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; nativeEvent: globalThis.KeyboardEvent }
  export interface ChangeEvent<T = Element> extends SyntheticEvent<T> { target: EventTarget & T }
  export interface FormEvent<T = Element> extends SyntheticEvent<T> {}
  export interface RefObject<T> { current: T | null }
  export interface MutableRefObject<T> { current: T }
  export type Dispatch<A> = (value: A) => void;
  export type SetStateAction<S> = S | ((prev: S) => S);
  export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useRef<T>(initial: T): MutableRefObject<T>;
  export function useRef<T>(initial: T | null): RefObject<T>;
  export function useRef<T = undefined>(): MutableRefObject<T | undefined>;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: any[]) => any>(fn: T, deps: readonly unknown[]): T;
  export function useId(): string;
  export function useSyncExternalStore<T>(subscribe: (onChange: () => void) => () => void, getSnapshot: () => T, getServerSnapshot?: () => T): T;
  export function memo<T>(component: T): T;
  export function createContext<T>(value: T): { Provider: ComponentType<{ value: T; children?: ReactNode }> };
  export function useContext<T>(ctx: { Provider: unknown }): T;
  export function lazy<T>(factory: () => Promise<{ default: T }>): T;
  export const Suspense: ComponentType<{ fallback?: ReactNode; children?: ReactNode }>;
  export const StrictMode: ComponentType<{ children?: ReactNode }>;
  export const Fragment: ComponentType<{ children?: ReactNode }>;
  export const version: string;
}
declare module 'react/jsx-runtime' {
  export namespace JSX {
    type Element = any;
    interface ElementClass {}
    /** Handlers are typed (so `(e) => ...` is contextually typed), any other attribute is accepted unchecked. */
    type DomProps = import('react').BaseAttrs<any> & { [attr: string]: any };
    interface IntrinsicElements { [name: string]: DomProps }
    interface IntrinsicAttributes { key?: string | number | null }
    interface ElementChildrenAttribute { children: {} }
  }
  export function jsx(type: any, props: any, key?: any): any;
  export function jsxs(type: any, props: any, key?: any): any;
  export const Fragment: any;
}
declare module 'react-dom/client' {
  export function createRoot(container: Element | DocumentFragment): { render(node: any): void; unmount(): void };
}
declare module 'react-dom' {
  export function createPortal(children: any, container: Element | DocumentFragment, key?: string | null): any;
}
