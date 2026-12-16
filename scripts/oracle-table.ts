import { oTable } from "../tests/reference/oracle.ts";
console.log(JSON.stringify([...oTable(4).entries()]));
