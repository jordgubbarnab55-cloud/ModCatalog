// Every piece of user-visible wording on the page lives here, and only here.
// index.html reads it through `data-text*` attributes, the scripts through
// `t(key, vars)` (text-lib.js).
//
// - Keys are grouped by area and addressed with a dotted path ("page.uploadButton").
// - A value is one string. "\n" starts a new line.
// - "{name}" marks a value the code fills in; keep the placeholders a key
//   already has (a missing one throws when the text is used).
// - Text that differs by a count has one key per variant (…One, …Other).
// - The catalog's own title and description (config.json) and mod data
//   (catalog.json) are not here.

export const TEXT = {
  // The header, the card layout switch, the search box and the filter button
  // in index.html (the elements carry data-text attributes).
  page: {
    defaultTitle: "Mod Catalog",
    uploadButton: "Upload a mod",
    layoutGroupLabel: "Card layout",
    listViewTitle: "List",
    listViewLabel: "List view",
    gridViewTitle: "Grid",
    gridViewLabel: "Grid view",
    searchPlaceholder: "Search by name, author or description…",
    searchLabel: "Search by name, author or description",
    filterButtonTitle: "Filter",
    filterButton: "Filter",
  },

  // The card list, its count line and the filter chips.
  catalog: {
    countOne: "{count} mod available",
    countOther: "{count} mods available",
    countFiltered: "{shown} of {total} shown",
    noMatches: "No mods match",
    allChip: "All",
    loadFailed: "Failed to load catalog: {message}",
    moreTags: "+{count}",
    cardLabel: "Details for {name}",
    downloadTitle: "Download {name}",
    downloadWithSize: "Download · {size}",
  },

  // The line under a mod's name: author, version, game version.
  meta: {
    separator: "•",
    version: "v{version}",
    gameVersion: "[{gameVersion}]",
  },

  // The details lightbox opened by a card.
  details: {
    tags: "Tags",
    file: "File",
    size: "Size",
    downloads: "Downloads",
    downloadsWithLatest: "{total} (latest version: {latest})",
  },

  modal: {
    closeLabel: "Close",
  },

  // Wording shared by several upload steps.
  common: {
    close: "Close",
    cancel: "Cancel",
    back: "Back",
    tryAgain: "Try again",
    continue: "Continue",
    checking: "Checking…",
    differentAccount: "Use a different account",
  },

  // Shown when config.json has no usable upload URL.
  notConfigured: {
    label: "Upload",
    heading: "Upload is not configured yet",
    body: "Uploads aren't available yet. Please check back later.",
  },

  // Signing in through the Discord link (#login=<code>).
  login: {
    label: "Signing you in",
    heading: "Signing you in…",
    deadLabel: "Link no longer valid",
    deadHeading: "This link has expired or was already used",
    deadBody: "Click the upload button in Discord again to get a fresh link.",
    pasteToken: "Paste a token instead",
    failedLabel: "Sign-in failed",
    failedHeading: "Could not sign you in",
    deadLinkNote: "Your Discord link is no longer valid, so this browser's saved sign-in is used instead.",
  },

  // Checking a stored token.
  check: {
    label: "Checking your token",
    heading: "Checking your token…",
    failedLabel: "Token check failed",
    failedHeading: "Could not check your token",
  },

  // Asking for a token pasted from Discord's /token.
  token: {
    label: "Upload token",
    heading: "Uploads use a token from Discord",
    body: "Run /token in the catalog's server and paste the reply here. It's stored in this browser, you will not have to re-enter it unless you clear site data.",
    placeholder: "mm_…",
    inputLabel: "Upload token",
  },

  // Upload a new mod, or update one.
  choice: {
    label: "Upload or update",
    heading: "What would you like to do?",
    signedIn: "Signed in as {username}.",
    uploadTitle: "Upload a new mod",
    uploadDetail: "Publish a mod that is not in the catalog yet.",
    updateTitle: "Update a mod",
    updateDetailOne: "Publish a new version of one of your {count} mod.",
    updateDetailOther: "Publish a new version of one of your {count} mods.",
    updateDetailNone: "Publish a new version of a mod you uploaded.",
    noOwnMods: "To update a mod you need to have previously uploaded one.",
  },

  // Choosing which of your mods to update.
  picker: {
    label: "Choose the mod to update",
    heading: "Choose the mod to update",
    hint: "You can change the files and metadata, except for the identifier.",
    searchPlaceholder: "Search your mods…",
    searchLabel: "Search your mods",
    listLabel: "Your mods",
    noMatches: "No mods match",
    countFiltered: "{shown} of {total} shown",
    countOne: "{count} mod",
    countOther: "{count} mods",
    noVersion: "no version",
    rowLabel: "{name}, {id}",
    rowLabelWithVersion: "{name}, v{version}, {id}",
  },

  // Dropping or picking the package.
  package: {
    label: "Package",
    heading: "Choose your package",
    hint: "One .zip, or the loose .utoc / .ucas / .pak files of the mod.",
    dropHeadline: "Drop the package here",
    dropHeadlineAgain: "Drop another package here",
    dropDetail: "or click to choose files",
    zoneLabel: "Choose the package files",
    zoneLabelAfterError: "Choose a different package. {error}",
    readingLabel: "Reading the package",
    reading: "Reading the package…",
    readingDetail: "{selection} - {size}",
    readFailed: "That package could not be read: {message}",
    notReadableZip: "That file is not a readable zip ({detail}).",
    tocInvalid: "That .utoc is not a valid UE container table ({detail}).",
    tocVersion: "That .utoc is TOC version {version}; the catalog accepts version {supported} (UE 5.6) only.",
    tocOnDemand: "OnDemand containers cannot be uploaded to the catalog.",
    tocTooLarge: "{name} is too large to read in the browser.",
    trailerUnreadable: "The package's metadata could not be read ({kind}); the form starts empty.",
    tagsDropped: "These tags aren't part of the catalog and won't be used: {tags}.",
    selectionZip: "{name}",
    selectionLoose: "{count} files ({names})",
  },

  // Why a picked set of files is not a package.
  selection: {
    nothing: "Pick a .zip, or the .utoc / .ucas / .pak files of one mod.",
    wrongTypes: "Only a .zip, or .utoc / .ucas / .pak files, are accepted.",
    zipAndLoose: "Pick a .zip or the loose files, not both.",
    manyZips: "One .zip per upload.",
    zipTooLarge: "That zip is over 2 GiB, the catalog's package limit.",
    duplicateName: "The same file name appears twice.",
    badFiles: "Pick exactly the .utoc, .ucas and .pak files of one mod.",
    nameMismatch: "The files must share one name (mod.utoc, mod.ucas, mod.pak).",
    incomplete: "A file is missing: a mod needs .utoc, .ucas, .pak. Please try again.",
    looseTooLarge: "Those files total over 2 GiB, the catalog's package limit.",
  },

  // Why a zip cannot be used (shapeProblem) and what is wrong with a broken one.
  zip: {
    unsafePath: "The zip has a member with an unsafe path.",
    multipleSets: "The zip holds more than one .utoc/.ucas/.pak set. Max one mod per package.",
    incompleteSet: "The zip has no complete .utoc/.ucas/.pak set sharing one name.",
    notAZip: "not a zip file",
    zip64Missing: "the ZIP64 end of central directory is missing",
    zip64LocatorMissing: "the ZIP64 locator is missing",
    zip64OutOfRange: "the ZIP64 end of central directory is out of range",
    zip64Corrupt: "the ZIP64 end of central directory is corrupt",
    centralDirectoryCorrupt: "the zip's central directory is corrupt",
    memberEncrypted: "“{name}” is encrypted",
    memberTooLarge: "“{name}” is too large to read here",
    truncated: "the zip is truncated",
    localHeaderCorrupt: "the zip's local header is corrupt",
    memberUndecompressable: "“{name}” could not be decompressed",
    memberUnsupportedMethod: "“{name}” uses an unsupported compression method ({method})",
    memberSizeMismatch: "“{name}” does not match its recorded size",
  },

  // The metadata editor.
  editor: {
    label: "Mod metadata",
    titleLabel: "Title *",
    authorLabel: "Author *",
    versionLabel: "Version",
    gameVersionLabel: "Game version",
    descriptionLabel: "Description",
    tagsLabel: "Tags",
    identifierLabel: "Identifier",
    imageLabel: "Image",
    titlePlaceholder: "Mod name",
    authorPlaceholder: "Author",
    versionPlaceholder: "e.g. 1.2.3",
    gameVersionPlaceholder: "e.g. 9.2.0",
    descriptionPlaceholder: "What does the mod do?",
    identifierPlaceholder: "auto-filled (Author.Title)",
    previewTitle: "Mod name",
    previewAuthor: "Author",
    forcedFieldTitle: "Set by the catalog",
    imagePickerLabel: "Mod image (PNG, JPEG, WebP, GIF or BMP)",
    imagePickerLabelCurrent: "Mod image: {label} (kept unless you choose another image)",
    currentCover: "Current cover",
    imageInfo: "{mime} · {kib} KiB",
    removeImage: "Remove the image",
    cancel: "Cancel",
    submit: "Upload",
    updating: "Updating “{name}” ({id}).",
    authorMismatch: "The catalog will publish this mod's author as “{username}” (your Discord username) instead of “{declared}”.",
    imageUnreadable: "“{name}” could not be read.",
    imageNotAnImage: "“{name}” is not a supported image (PNG, JPEG, WebP, GIF or BMP).",
    imageTooLarge: "Image is {kib} KiB; the hard limit is {limit} MiB. Choose a smaller image.",
    imageConverting: "Converting the image to WebP…",
    imageDownscale: "Image is bigger than 512 KiB, it will be downscaled before uploading.",
    imageUndecodable: "“{name}” could not be decoded as an image.",
    imageDropNothing: "Drop an image file (PNG, JPEG, WebP, GIF or BMP) on the square, or click it to browse.",
  },

  // Confirming, sending and the result.
  send: {
    confirmLabel: "Confirm upload",
    confirmNew: "Upload “{title}” to the catalog?",
    confirmNewWithVersion: "Upload “{title}” v{version} to the catalog?",
    confirmUpdate: "Update “{title}”?",
    confirmUpdateWithVersion: "Update “{title}” to v{version}?",
    replacesCurrent: "This replaces the current version",
    upload: "Upload",
    update: "Update",
    backToEditor: "Back to the editor",
    hashing: "Checking {name}…",
    uploadingFile: "Uploading {name}…",
    uploadingPart: "Uploading {name} - part {part}/{count}…",
    uploadingDetails: "Uploading the details…",
    failed: "The upload failed: {message}",
    processingHeading: "Your mod is now processing",
    uploadedNew: "“{title}” is now uploaded",
    uploadedUpdate: "The update of “{title}” is now uploaded",
    done: "Done. “{title}” is now in the catalog.",
    doneWithVersion: "Done. “{title}” v{version} is now in the catalog.",
  },

  // What the page says for a Worker (or network) reply. The page picks its
  // own wording by HTTP status and never shows the Worker's own text.
  errors: {
    network: "Network error. Check your connection and try again.",
    serverError: "Server error (HTTP {status}). Please try again.",
    unexpected: "Unexpected response (HTTP {status}). Please try again.",
    // an upload request
    upload: {
      "202": "Your mod is now being processed. It will be visible both here and on Discord in a little bit.",
      "400": "The server rejected the upload: send one .zip, or the .utoc/.ucas/.pak files of one mod.",
      "401": "Token is not valid. Get a fresh one in Discord with /token.",
      "411": "The browser could not send the file size. Please try again.",
      "413": "One upload was over 100 MB. Upload the loose .utoc/.ucas/.pak files instead of a big .zip.",
      "429": "You hit the daily upload quota. Try again tomorrow.",
      "502": "The upload service is down. Please contact the administrators.",
      "503": "Uploads aren't set up yet. Please contact the administrators.",
    },
    // GET /whoami
    whoami: {
      "401": "The catalog rejected that token: unknown or revoked token. Get a fresh one in Discord with /token.",
    },
    // POST /auth/redeem, by status and then by the reply's `reason`
    redeem: {
      "404": "This link is not valid. Click the upload button in Discord again.",
      "410": {
        used: "This link has already been used. Click the upload button in Discord again.",
        expired: "This link has expired. Click the upload button in Discord again.",
      },
    },
  },
};
