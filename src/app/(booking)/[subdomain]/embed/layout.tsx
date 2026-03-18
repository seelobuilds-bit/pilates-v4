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
          overflow-x: hidden !important;
          overflow-y: auto !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        body > div,
        body > div > div,
        body > div > div > div,
        main,
        section,
        article {
          background: transparent !important;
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
        style={{ minHeight: "100vh", overflowX: "hidden", overflowY: "auto", background: "transparent" }}
      >
        {children}
      </div>
    </>
  )
}
