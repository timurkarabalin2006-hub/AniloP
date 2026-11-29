import { Controller, Post, UploadedFiles, UseGuards, UseInterceptors } from "@nestjs/common";
import { MasterGuard } from "../auth/master.guard";
import { FilesInterceptor } from "@nestjs/platform-express";
import { ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ImportService } from "./import.service";

@ApiTags("import")
@Controller("api/import")
export class ImportController {
  constructor(private readonly importer: ImportService) {}

  @Post()
  @UseGuards(MasterGuard)
  @ApiOperation({ summary: "Загрузка новых данных: набор CSV (shifts.csv, states.csv, …) или zip-архив с ними" })
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(FilesInterceptor("files", 20, { limits: { fileSize: 50 * 1024 * 1024 } }))
  upload(@UploadedFiles() files: Express.Multer.File[] = []) {
    return this.importer.importFiles(files);
  }
}
