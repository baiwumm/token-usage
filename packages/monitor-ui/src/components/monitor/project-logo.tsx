// Project identity tile: the first loadable logo candidate, else the folder
// mark (shared with the web's project list — docs/ui-spec.md「项目与仓库」).
// Candidates follow the web's order (typed logo URL, then the uploaded logo)
// and a failed image falls through to the next one, so a stale link never
// masks a fresh upload — or the other way round.

import { useState } from "react";

import { ProjectFolderMark } from "./project-folder-mark";

export function ProjectLogo({
  urls,
  name,
  className,
  dimension,
}: {
  /** Logo candidates in display order; empty → folder tile. */
  urls: string[];
  /** Display name, kept for the tooltip and the un-attributed group. */
  name: string;
  /** Size + radius classes, shared by the <img> and the tile. */
  className: string;
  /** width/height attributes for the <img>, and the tile's icon scale (px). */
  dimension: number;
}) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const url = urls.find((candidate) => !failed.has(candidate));

  if (url) {
    return (
      <img
        alt=""
        className={`${className} shrink-0 object-cover`}
        height={dimension}
        src={url}
        width={dimension}
        onError={() => setFailed((previous) => new Set(previous).add(url))}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${className} inline-flex shrink-0 items-center justify-center`}
      title={name}
    >
      {/* HeroUI's Button CSS forces every child svg to size-5/size-4, which
          shrank the mark inside the project rows; the important utilities
          keep it at the tile's full size, exactly like an uploaded logo. */}
      <ProjectFolderMark className="m-0! size-full!" size={dimension} />
    </span>
  );
}
