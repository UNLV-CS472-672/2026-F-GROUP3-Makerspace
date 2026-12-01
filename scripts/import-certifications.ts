import fs from "node:fs";

import { PrismaClient } from "@prisma/client";
import { parse } from "csv-parse/sync";
import "dotenv/config";

const prisma = new PrismaClient();

const csvPath = "data/imports/students.csv";
const shouldImport = process.argv.includes("--import");



interface StudentCSV {
  "NSHE #": string;
  "Safety Walk Through"?: string;
  "ME 130"?: string;
}

interface CertificationAward {
  studentId: string;
  certificationId: string;
}

// Follow PR #77's training validation rules.
function parseFlag(value: string): boolean | undefined {
  const normalized = value.trim().toLowerCase();

  if (["yes", "true", "1"].includes(normalized)) {
    return true;
  }

  if (["no", "false", "0", ""].includes(normalized)) {
    return false;
  }

  return undefined;
}

async function main() {
  const file = fs.readFileSync(csvPath, "utf8");

  const rows = parse(file, {
    columns: (headers: string[]) =>
      headers.map((header) => header.trim() || false),
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count_more: true,
  }) as StudentCSV[];

  // Retrieve existing certification records.
  const safetyRecords = await prisma.certification.findMany({
    where: { name: "Safety Walk Through" },
  });

  const me130Records = await prisma.certification.findMany({
    where: { name: "ME 130" },
  });

  if (safetyRecords.length !== 1 || me130Records.length !== 1) {
    throw new Error(
      "Expected exactly one Safety Walk Through and one ME 130 certification."
    );
  }

  const safetyCertification = safetyRecords[0];
  const me130Certification = me130Records[0];

  console.log("Certification mapping:");
  console.log(`Safety: ${safetyCertification.name}`);
  console.log(`ME 130: ${me130Certification.name}`);

  // Retrieve existing students and their certifications.
  const students = await prisma.student.findMany({
    select: {
      id: true,
      nsheId: true,
      certifications: {
        select: {
          certificationId: true,
        },
      },
    },
  });

  const studentMap = new Map(
    students.map((student) => [student.nsheId, student])
  );

  const awards: CertificationAward[] = [];
  const seenAwards = new Set<string>();

  let invalidCount = 0;
  let unmatchedCount = 0;
  let matchedCount = 0;
  let existingCount = 0;
  let duplicateCount = 0;

  let safetyCount = 0;
  let me130Count = 0;

  for (const [index, row] of rows.entries()) {
    const nsheId = (row["NSHE #"] ?? "").trim();

    const safety = parseFlag(row["Safety Walk Through"] ?? "");

    const me130 = parseFlag(row["ME 130"] ?? "");

    // Validate NSHE ID and certification values.
    if (
      !nsheId ||
      safety === undefined ||
      me130 === undefined
    ) {
      console.log(`Invalid student at CSV row ${index + 2}`);
      invalidCount++;
      continue;
    }

    // Match an existing student.
    const student = studentMap.get(nsheId);

    if (!student) {
      console.log(`Unmatched student at CSV row ${index + 2}`);
      unmatchedCount++;
      continue;
    }

    matchedCount++;

    const requestedCertifications: string[] = [];

    if (safety) {
      requestedCertifications.push(safetyCertification.id);
    }

    if (me130) {
      requestedCertifications.push(me130Certification.id);
    }

    for (const certificationId of requestedCertifications) {
      // Check whether the student already has the certification.
      const alreadyCertified = student.certifications.some(
        (certification) =>
          certification.certificationId === certificationId
      );

      if (alreadyCertified) {
        existingCount++;
        continue;
      }

      // Prevent duplicate awards within the CSV.
      const key = `${student.id}:${certificationId}`;

      if (seenAwards.has(key)) {
        duplicateCount++;
        continue;
      }

      seenAwards.add(key);

      awards.push({
        studentId: student.id,
        certificationId,
      });

      if (certificationId === safetyCertification.id) {
        safetyCount++;
      } else {
        me130Count++;
      }
    }
  }

  // Display the import preview.
  console.log("\nCertification import summary:");
  console.log(`Total CSV rows: ${rows.length}`);
  console.log(`Matched rows: ${matchedCount}`);
  console.log(`Invalid rows: ${invalidCount}`);
  console.log(`Unmatched rows: ${unmatchedCount}`);
  console.log(`Existing certification assignments: ${existingCount}`);
  console.log(`Duplicate CSV assignments: ${duplicateCount}`);

  console.log("\nNew certifications:");
  console.log(`Safety Walk Through: ${safetyCount}`);
  console.log(`ME 130: ${me130Count}`);
  console.log(`Total new certifications: ${awards.length}`);

  // Preview mode does not modify the database.
  if (!shouldImport) {
    console.log("\nPreview complete. No database changes made.");
    return;
  }

  if (awards.length === 0) {
    console.log("\nNo new certifications to import.");
    return;
  }

  // Insert new certification assignments.
  const result = await prisma.studentCertification.createMany({
    data: awards,
    skipDuplicates: true,
  });

  console.log(
    `\nSuccessfully imported ${result.count} certifications.`
  );
}

main()
  .catch((error) => {
    console.error("Certification import failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });