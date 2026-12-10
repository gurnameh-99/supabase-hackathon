import { Press_Start_2P, VT323 } from "next/font/google";

export const pixelTitle = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-pixel-title" });
export const pixelBody = VT323({ weight: "400", subsets: ["latin"], variable: "--font-pixel" });
export const pixelFonts = `${pixelTitle.variable} ${pixelBody.variable}`;
