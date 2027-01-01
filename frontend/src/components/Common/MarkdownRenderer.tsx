import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Box, Link } from "@mui/material";
import { visuallyHidden } from "./visuallyHidden";

interface MarkdownRendererProps {
  content?: string | null;
}

// Reports are embedded in pages that already have an <h1>, so report headings sit one level deeper
// for assistive technology while keeping the visual scale defined below.
const markdownComponents: Components = {
  a: ({ node, children, ...props }) => (
    <Link {...props} target="_blank" rel="noopener noreferrer">
      {children}{" "}
      <Box component="span" sx={visuallyHidden}>
        (opens in new tab)
      </Box>
    </Link>
  ),
  h1: ({ node, ...props }) => <h1 aria-level={2} {...props} />,
  h2: ({ node, ...props }) => <h2 aria-level={3} {...props} />,
  h3: ({ node, ...props }) => <h3 aria-level={4} {...props} />,
  h4: ({ node, ...props }) => <h4 aria-level={5} {...props} />,
  h5: ({ node, ...props }) => <h5 aria-level={6} {...props} />,
  // Overflowing content must be focusable, otherwise keyboard users cannot scroll it.
  table: ({ node, ...props }) => (
    <div className="table-scroll" role="region" aria-label="Report table" tabIndex={0}>
      <table {...props} />
    </div>
  ),
  pre: ({ node, ...props }) => <pre role="region" aria-label="Code block" tabIndex={0} {...props} />,
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  if (!content) return null;

  return (
    <Box
      sx={{
        color: "text.primary",
        fontSize: "0.95rem",
        lineHeight: 1.7,
        "& h1, & h2, & h3, & h4, & h5, & h6": {
          fontWeight: 700,
          color: "#F8FAFC",
          mt: 2.5,
          mb: 1.5,
          letterSpacing: "-0.01em",
        },
        "& h1": { fontSize: "1.75rem", borderBottom: "1px solid rgba(255,255,255,0.1)", pb: 1 },
        "& h2": { fontSize: "1.4rem", color: "primary.main" },
        "& h3": { fontSize: "1.2rem" },
        "& h4": { fontSize: "1.05rem" },
        "& p": { mb: 1.5 },
        "& ul, & ol": { pl: 3, mb: 1.5 },
        "& li": { mb: 0.5 },
        "& a": {
          color: "primary.main",
          textDecoration: "none",
          fontWeight: 600,
          "&:hover": { textDecoration: "underline" },
        },
        "& blockquote": {
          borderLeft: "4px solid #06B6D4",
          pl: 2,
          py: 0.5,
          my: 1.5,
          bgcolor: "rgba(6, 182, 212, 0.05)",
          borderRadius: "0 4px 4px 0",
          fontStyle: "italic",
        },
        "& code": {
          fontFamily: "'JetBrains Mono', monospace",
          bgcolor: "rgba(0, 0, 0, 0.35)",
          px: 0.8,
          py: 0.3,
          borderRadius: "4px",
          fontSize: "0.85em",
          color: "#38BDF8",
        },
        "& pre": {
          bgcolor: "#070B14",
          border: "1px solid rgba(255,255,255,0.08)",
          borderRadius: "8px",
          p: 2,
          overflowX: "auto",
          my: 2,
          "& code": {
            bgcolor: "transparent",
            p: 0,
            color: "#E2E8F0",
          },
        },
        "& .table-scroll": {
          overflowX: "auto",
          my: 2,
          borderRadius: "8px",
          border: "1px solid rgba(255, 255, 255, 0.1)",
        },
        "& table": {
          width: "100%",
          borderCollapse: "collapse",
        },
        "& th": {
          bgcolor: "rgba(6, 182, 212, 0.15)",
          color: "#FFF",
          fontWeight: 700,
          textAlign: "left",
          p: 1.5,
          borderBottom: "1px solid rgba(255, 255, 255, 0.15)",
          fontSize: "0.85rem",
          textTransform: "uppercase",
        },
        "& td": {
          p: 1.5,
          borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
          fontSize: "0.9rem",
        },
        "& tr:hover td": {
          bgcolor: "rgba(255, 255, 255, 0.03)",
        },
        "& hr": {
          border: "none",
          borderTop: "1px solid rgba(255, 255, 255, 0.1)",
          my: 3,
        },
      }}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content}
      </ReactMarkdown>
    </Box>
  );
};
