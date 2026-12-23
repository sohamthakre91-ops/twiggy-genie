import "./style.css";
export const metadata = {
  title: "Twiggy Genie · Your food assistant",
  description: "Find a meal that fits your taste and budget.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
