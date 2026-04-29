import fs from "fs";
import path from "path";

const IGNORE = ["node_modules", ".git", "dist", "build"];

function getDirectoryStructure(dirPath) {
  const stats = fs.statSync(dirPath);

  if (!stats.isDirectory()) {
    return {
      name: path.basename(dirPath),
      type: "file",
    };
  }

  return {
    name: path.basename(dirPath),
    type: "folder",
    children: fs.readdirSync(dirPath)
      .filter(name => !IGNORE.includes(name))
      .map(child =>
        getDirectoryStructure(path.join(dirPath, child))
      ),
  };
}

// 👉 Set your root directory
const ROOT_DIR = "./";

const structure = getDirectoryStructure(ROOT_DIR);

fs.writeFileSync(
  "directory-structure.json",
  JSON.stringify(structure, null, 2)
);

console.log("✅ Clean directory structure saved!");