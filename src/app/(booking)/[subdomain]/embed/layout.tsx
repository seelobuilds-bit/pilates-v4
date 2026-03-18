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
        body > div,
        body > div > div,
        body > div > div > div,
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
