/** Style sheets are bundled by esbuild (scripts/build.ts); importing one only has a side effect. */
declare module '*.css';
/** the 3D model of «Анатомия»: the import gives the address of the built file */
declare module '*.mesh' {
  const url: string;
  export default url;
}
