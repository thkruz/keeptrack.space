/** Image imports resolve to the URL the bundler emits. */
declare module '*.png' {
  const url: string;
  export default url;
}
