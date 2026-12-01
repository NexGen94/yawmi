/** An outcome code (G- and eight hex digits), in the Latin face and always left to right, so a Latin
 *  code keeps its order inside an Arabic line. */
export function Code({ code }: { code: string }) {
  return (
    <bdi dir="ltr" class="code-latin">
      {code}
    </bdi>
  );
}
