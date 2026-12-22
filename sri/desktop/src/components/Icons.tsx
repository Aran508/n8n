import type { SVGProps } from 'react';

const base = (d: string | string[]) =>
  function Icon(props: SVGProps<SVGSVGElement>) {
    return (
      <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
        {(Array.isArray(d) ? d : [d]).map((p, i) => (
          <path key={i} d={p} />
        ))}
      </svg>
    );
  };

export const IHome = base(['M3 11l9-7 9 7', 'M5 10v10h14V10']);
export const IFolder = base('M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z');
export const IAnalysis = base(['M4 20V10', 'M9 20V4', 'M14 20v-7', 'M19 20v-11']);
export const IStudio = base(['M3 6h18', 'M3 12h18', 'M3 18h18', 'M7 4v4', 'M15 10v4', 'M10 16v4']);
export const IMixer = base(['M6 4v16', 'M12 4v16', 'M18 4v16', 'M4 14h4', 'M10 8h4', 'M16 16h4']);
export const ISamples = base(['M9 18V5l12-2v13', 'M9 18a3 3 0 11-6 0 3 3 0 016 0z', 'M21 16a3 3 0 11-6 0 3 3 0 016 0z']);
export const IAI = base(['M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3', 'M8 8h8v8H8z', 'M5.6 5.6l2 2', 'M16.4 16.4l2 2']);
export const ISettings = base(['M12 15a3 3 0 100-6 3 3 0 000 6z', 'M19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1a1.6 1.6 0 00-2.7-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.6 1.6 0 003 15H3a2 2 0 110-4h.1a1.6 1.6 0 001.1-2.7l-.1-.1a2 2 0 112.8-2.8l.1.1A1.6 1.6 0 009 3.1V3a2 2 0 114 0v.1a1.6 1.6 0 002.7 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7H21a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z']);
export const IPlus = base(['M12 5v14', 'M5 12h14']);
export const IPlay = base('M7 4l13 8-13 8z');
export const IPause = base(['M7 4v16', 'M17 4v16']);
export const IStop = base('M6 6h12v12H6z');
export const IBack = base(['M19 20L9 12l10-8', 'M5 4v16']);
export const IUndo = base(['M9 14L4 9l5-5', 'M4 9h11a5 5 0 010 10h-3']);
export const IRedo = base(['M15 14l5-5-5-5', 'M20 9H9a5 5 0 000 10h3']);
export const IScissors = base(['M6 9a3 3 0 100-6 3 3 0 000 6z', 'M6 21a3 3 0 100-6 3 3 0 000 6z', 'M20 4L8.1 15.9', 'M14.5 14.5L20 20', 'M8.1 8.1L12 12']);
export const ICopy = base(['M9 9h11v11H9z', 'M5 15H4V4h11v1']);
export const ITrash = base(['M3 6h18', 'M8 6V4h8v2', 'M6 6l1 14h10l1-14']);
export const IUpload = base(['M12 16V4', 'M7 9l5-5 5 5', 'M4 20h16']);
export const IDownload = base(['M12 4v12', 'M7 11l5 5 5-5', 'M4 20h16']);
export const ISearch = base(['M11 18a7 7 0 100-14 7 7 0 000 14z', 'M21 21l-4.3-4.3']);
export const IBell = base(['M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9', 'M10 21h4']);
export const IArrow = base(['M5 12h14', 'M13 6l6 6-6 6']);
export const IChevron = base('M9 6l6 6-6 6');
export const IZoomIn = base(['M11 18a7 7 0 100-14 7 7 0 000 14z', 'M21 21l-4.3-4.3', 'M11 8v6', 'M8 11h6']);
export const IZoomOut = base(['M11 18a7 7 0 100-14 7 7 0 000 14z', 'M21 21l-4.3-4.3', 'M8 11h6']);
export const IX = base(['M6 6l12 12', 'M18 6L6 18']);
export const IWave = base(['M2 12h2', 'M6 8v8', 'M10 4v16', 'M14 7v10', 'M18 10v4', 'M22 12h0']);
export const ILock = base(['M5 11h14v10H5z', 'M8 11V7a4 4 0 018 0v4']);
export const IPiano = base(['M3 5h18v14H3z', 'M8 5v14', 'M13 5v14', 'M18 5v14', 'M6.5 5v8', 'M10.5 5v8', 'M16 5v8']);
export const IDrum = base(['M4 9c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 9v7c0 1.7 3.6 3 8 3s8-1.3 8-3V9', 'M15 3l-3 6', 'M19 4l-5 5']);
