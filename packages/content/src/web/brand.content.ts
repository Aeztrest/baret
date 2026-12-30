/**
 * /brand: the logo, the colours, the type and the words, for whoever writes about Baret or puts
 * its logo somewhere. The rules behind it: docs/BRAND.md. Rules this page keeps:
 *  - Hex values and file paths are not copy. They live in apps/web/src/brand and are tested
 *    against the tokens and the files.
 *  - The texts to copy say what is live and what is not, like every other page.
 */
export const brand = {
  meta: {
    description:
      "Baret's logo files, colours, type, banners and ready texts, with the few rules for using them.",
  },
  title: "Take what you need.",
  body: "Baret's logo, colours, type and words. Every picture has its file.",
  download: "Download everything",
  zip: "ZIP, {size} MB",
  nav: "On this page",
  stops: {
    logo: "Logo",
    colours: "Colours",
    type: "Type",
    pictures: "Pictures",
    words: "Words",
    rules: "Rules",
  },

  logo: {
    title: "The logo",
    body: "Pick a form and the ground it will stand on. You get the file that belongs there.",
    formLabel: "Form",
    groundLabel: "Ground",
    forms: { horizontal: "Horizontal", stacked: "Stacked", mark: "Mark", word: "Word" },
    grounds: {
      light: "Light",
      dark: "Dark",
      orange: "Orange",
      print: "One colour",
      knockout: "One colour, on dark",
    },
    alt: "The Baret logo, {form}, on this ground: {ground}",
    svg: "Download SVG",
    png: "Download PNG",
    note: "The PNG has no background. If a program can open the SVG, use the SVG.",
  },

  drawing: {
    title: "A hard hat with a slit to look through",
    body: "Baret is Turkish for a hard hat. You put it on before you walk onto the site. The slit is the product: it looks before you sign.",
    space: {
      title: "Room around it",
      body: "Keep half the logo's height free on every side.",
      alt: "The logo inside a frame that stands half the logo's height away from it",
    },
    small: {
      title: "How small it can get",
      body: "The mark: 16 px wide. The horizontal logo: 88 px wide. Any smaller and the slit closes.",
      alt: "The mark and the horizontal logo at their smallest sizes",
    },
  },

  colours: {
    title: "One orange, and quiet around it",
    body: "Press a colour to copy its hex value.",
    copy: "Copy {name}, {hex}",
    copied: "Copied",
    failed: "Your browser refused the copy. The value is {hex}.",
    names: {
      orange: {
        name: "Orange",
        use: "Baret itself. The one thing to press, one full field a page.",
      },
      concrete: { name: "Concrete", use: "The page" },
      chalk: { name: "Chalk", use: "Cards and sheets" },
      ink: { name: "Ink", use: "Words" },
      night: { name: "Night", use: "Where a page opens and ends" },
    },
    print: "In print, ask for Pantone Orange 021 C. It is close, not equal, so check a proof.",
    verdicts: {
      title: "Three colours that mean something",
      body: "Green, amber and red are Baret's answers. Use them for nothing else, and always write the word beside them.",
      onDark: "On dark",
    },
  },

  type: {
    title: "Four faces, one job each",
    body: "All four are open source under the SIL Open Font License.",
    get: "Get {name}",
    faces: {
      archivo: {
        use: "Headings, 600, a little wide",
        sample: "Can you trust your agent with your money?",
      },
      instrument: {
        use: "Everything you read",
        sample: "One changed address and the money is gone. Nobody can take the payment back.",
      },
      jetbrains: { use: "Addresses, amounts and code", sample: "0x7a3f91c04e2b 0.01 USDC" },
      stencil: { use: "The word in the logo, nothing else", sample: "BARET" },
    },
  },

  pictures: {
    title: "Ready to post",
    items: {
      avatar: { name: "Profile picture", body: "Works in a square and in a circle." },
      x: { name: "X header", body: "1500 by 500" },
      linkedin: { name: "LinkedIn cover", body: "2256 by 382" },
      share: { name: "Share card", body: "1200 by 630" },
    },
    alt: {
      avatar: "The mark in ink on an orange square",
      x: "The Baret logo on a dark field of address characters",
      linkedin: "The Baret logo on a dark field of address characters, wide and low",
      share: "The Baret logo on a light grid with an orange bar at the foot",
    },
    download: "Download {name}",
    film: {
      name: "The board",
      body: "Ten seconds, no sound, made to loop. Your agent thinks it pays your shop, the signature pays a thief, Baret blocks it.",
      label: "The board turns from YOUR SHOP to A THIEF to BLOCKED",
      mp4: "Download MP4",
      gif: "Download GIF",
    },
  },

  words: {
    title: "Words you can copy",
    copy: "Copy",
    copied: "Copied",
    items: [
      { name: "The line", text: "Check it first. Then sign." },
      {
        name: "One sentence",
        text: "Baret checks what an AI agent or a wallet is about to sign, before it signs.",
      },
      {
        name: "One paragraph",
        text: "Baret checks what an AI agent or a wallet is about to sign. One API call before the signature compares what was asked with what the signature would do, applies the owner's rules and answers Safe, Caution or Blocked with the reasons. It reads EVM chains, Stellar and NEAR. For agents it adds a spending limit on chain. Neither the API nor the contracts have had an outside audit.",
      },
    ],
    name: "Write Baret, with one capital. All capitals belong to the logo. Packages and addresses are lowercase: @baret/guard, usebaret.com.",
    promise:
      "Say what Baret checked. Do not say that it makes anyone safe, that it is audited or that a chain endorses it.",
  },

  rules: {
    title: "Please do not",
    items: {
      stretch: "Stretch or tilt it",
      recolour: "Give it another colour",
      busy: "Put colour on colour",
      redraw: "Draw another hat",
    },
    closing:
      "You may use these files to write about Baret or to link to it. Do not use them as your own logo or to suggest that Baret stands behind your product.",
  },

  end: {
    title: "Something missing?",
    body: "Tell us the size and the place, and we will make the file.",
    primary: {
      label: "Ask for a file",
      href: "https://github.com/Aeztrest/baret/issues/new?title=Brand%20file%20request",
    },
    secondary: { label: "Read the docs", href: "/docs" },
  },
} as const;
export type BrandContent = typeof brand;
