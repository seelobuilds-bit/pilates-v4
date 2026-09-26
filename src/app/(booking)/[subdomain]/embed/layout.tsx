export default function EmbedLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      <style>{`
        .studio-brand-scope:has(.embed-transparent-shell) {
          --studio-shell: transparent !important;
          background: transparent !important;
          background-color: transparent !important;
        }

        .embed-transparent-shell {
          --studio-shell: transparent !important;
          background: transparent !important;
          background-color: transparent !important;
        }

        html,
        body {
          background: transparent !important;
          overflow: hidden !important;
          margin: 0 !important;
          padding: 0 !important;
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }
        /* Pop-ups (dialogs, their backdrop, dropdowns) are rendered straight under <body> and carry
           data-state: they keep their own panel and backdrop, as on the booking page. Opened as a
           normal page (not inside an iframe), a see-through pop-up drew over the form behind it. */
        body > div:not([data-state]),
        body > div > div:not([data-state]),
        body > div > div > div:not([data-state]),
        main,
        section,
        article {
          background: transparent !important;
        }
        html::-webkit-scrollbar,
        body::-webkit-scrollbar {
          display: none !important;
        }
        #__next,
        [data-nextjs-scroll-focus-boundary],
        [data-next-breadcrumb],
        [data-next-route-announcer],
        [data-nextjs-toast] {
          background: transparent !important;
        }
      `}</style>
      <div
        className="embed-transparent-shell bg-transparent"
        style={{ overflow: "hidden", background: "transparent" }}
      >
        {children}
      </div>
    </>
  )
}
