import { createUploadthing, type FileRouter } from "uploadthing/next";
import { UTApi, UploadThingError } from "uploadthing/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const f = createUploadthing();

// FileRouter for your app, can contain multiple FileRoutes
export const ourFileRouter = {
  // Define as many FileRoutes as you like, each with a unique routeSlug
  imageUploader: f({
    image: {
      /**
       * For full list of options and defaults, see the File Route API reference
       * @see https://docs.uploadthing.com/file-routes#route-config
       */
      maxFileSize: "16MB",
      maxFileCount: 3,
    },
    // A multi-page PDF is useful when the artwork contains several pages.
    pdf: {
      maxFileSize: "16MB",
      maxFileCount: 3,
    },
    blob: {
      maxFileSize: "16MB",
      maxFileCount: 3,
    },
  })
    // Set permissions and file types for this FileRoute
    .middleware(async () => {
      const user = await getCurrentUser();

      if (!user) {
        throw new UploadThingError("Unauthorized");
      }

      return { userId: user.id };
    })
    .onUploadComplete(async ({ metadata, file }) => {
      if (file.size > 10 * 1024 * 1024) {
        await new UTApi().deleteFiles(file.key);
        throw new UploadThingError("Files must be 10 MB or smaller.");
      }
      // This code RUNS ON YOUR SERVER after upload
      // console.log("Upload complete for userId:", metadata.userId);
      console.log("File uploaded:", file);
      await prisma.uploadedFile.upsert({
        where: { key: file.key },
        update: { userId: metadata.userId },
        create: { key: file.key, userId: metadata.userId },
      });
      
      // !!! Whatever is returned here is sent to the clientside `onClientUploadComplete` callback
      return {
        uploadedBy: metadata.userId,
      };
    }),

  publicQuoteUploader: f({
    image: {
      maxFileSize: "16MB",
      maxFileCount: 3,
    },
    pdf: {
      maxFileSize: "16MB",
      maxFileCount: 3,
    },
  })
    .middleware(async ({ req, files }) => {
      const limit = rateLimit(`public-quote-upload:${getClientIp(req)}`, {
        limit: 10,
        windowMs: 10 * 60 * 1000,
      });
      if (!limit.success) {
        throw new UploadThingError("Too many uploads. Please try again later.");
      }

      if (files.length > 3) {
        throw new UploadThingError("Upload up to 3 files at a time.");
      }

      if (files.some((file) => file.size > 10 * 1024 * 1024)) {
        throw new UploadThingError("Files must be 10 MB or smaller.");
      }

      return { scope: "public-quote" };
    })
    .onUploadComplete(async ({ metadata, file }) => {
      if (file.size > 10 * 1024 * 1024) {
        await new UTApi().deleteFiles(file.key);
        throw new UploadThingError("Files must be 10 MB or smaller.");
      }

      return {
        scope: metadata.scope,
      };
    }),
} satisfies FileRouter;

export type OurFileRouter = typeof ourFileRouter;
